import type { Readable } from 'node:stream';
import {
  isFolderRole,
  MAIL_MAX_MESSAGE_BYTES,
  type MailAddress,
  type MailAttachment,
  type MailFolder,
  type MailFolderRole,
} from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type {
  FetchMessageObject,
  FetchQueryObject,
  ListResponse,
  MessageAddressObject,
  MessageStructureObject,
  SearchObject,
} from 'imapflow';
import type { AttachmentContent } from '../messages/message-parsing';
import { authenticationOfHeader, messageIdsOf, unsubscribeOf } from '../messages/message-parsing';
import type { MailBackend, MessageView } from '../providers/mail-backend';
import type { ImapAccount, ImapClient, ImapPool } from './imap-pool';
import { imapFailure } from './imap-pool';

const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const unb64 = (value: string) => Buffer.from(value, 'base64url').toString('utf8');

/** A folder of an IMAP server, as an id: its path. */
export const imapFolderId = (path: string) => `i.${b64(path)}`;
const pathOfFolderId = (id: string) => (id.startsWith('i.') ? unb64(id.slice(2)) : undefined);

/** A message of an IMAP server: its mailbox, its folder, its UID there (and the UIDs' era). */
export const imapMessageId = (
  mailboxId: string,
  path: string,
  uidValidity: bigint | string,
  uid: number,
) => `i.${mailboxId}.${b64(path)}.${uidValidity}.${uid}`;

export function parseImapMessageId(id: string) {
  const [prefix, mailboxId, path, uidValidity, uid] = id.split('.');
  if (prefix !== 'i' || !mailboxId || path === undefined || !uidValidity || !uid) return undefined;
  const number = Number(uid);
  if (!Number.isSafeInteger(number) || number <= 0) return undefined;
  return { mailboxId, path: unb64(path), uidValidity, uid: number };
}

/** The mailbox a message id names, when it is an IMAP one. */
export const imapMailboxOf = (id: string) => parseImapMessageId(id)?.mailboxId;

const SPECIAL_USE_ROLES: Record<string, MailFolderRole> = {
  '\\Inbox': 'inbox',
  '\\Sent': 'sent',
  '\\Trash': 'trash',
  '\\Junk': 'spam',
  '\\Archive': 'archive',
};

const FETCH_QUERY: FetchQueryObject = {
  uid: true,
  flags: true,
  envelope: true,
  bodyStructure: true,
  internalDate: true,
  size: true,
  headers: ['references', 'list-unsubscribe', 'authentication-results'],
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many messages a page looks at beyond its own, to sort them by date. */
const LOOKAHEAD = 50;

const unbracket = (id: string | undefined) => (id ? id.trim().replace(/^<|>$/g, '') : null);

function addresses(list: readonly MessageAddressObject[] | undefined): MailAddress[] {
  return (list ?? [])
    .filter((entry) => entry.address)
    .map((entry) => ({ address: entry.address ?? '', name: entry.name || null }));
}

/** The files of a message's structure: its leaves that aren't its text. */
function attachmentsOf(structure: MessageStructureObject | undefined): MailAttachment[] {
  const found: MailAttachment[] = [];
  const walk = (node: MessageStructureObject, parentType: string | null) => {
    if (node.childNodes?.length) {
      for (const child of node.childNodes) walk(child, node.type);
      return;
    }
    const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
    const isText = node.type === 'text/plain' || node.type === 'text/html';
    const inline =
      Boolean(node.id) && parentType === 'multipart/related' && node.disposition !== 'attachment';
    if (isText && !filename && node.disposition !== 'attachment') return;
    if (!node.part) return;
    found.push({
      id: node.part,
      name: filename ?? (node.type.startsWith('image/') ? 'image' : 'file'),
      contentType: node.type,
      size: node.size ?? 0,
      inline,
      contentId: node.id ? node.id.replace(/^<|>$/g, '') : null,
    });
  };
  if (structure) walk(structure, null);
  return found;
}

/** One header's value in a fetch's header lines (unfolded). */
function header(headers: Buffer | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const unfolded = headers.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const line = unfolded.split(/\r?\n/).find((entry) => entry.toLowerCase().startsWith(`${name}:`));
  return line?.slice(name.length + 1).trim();
}

async function bytesOf(stream: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HTTPException(413, { message: 'This message is too large.' });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export interface ImapBackendOptions {
  mailboxId: string;
  account: () => ImapAccount;
  pool: ImapPool;
  /** The drafts, which the app keeps. */
  drafts: MailBackend & { folderOf(folder: string): unknown };
  /** Called with the sign-in's failure, or `null` once it works again. */
  onLinkState: (error: string | null) => void;
  /** Its inbox's unread count, as last seen. */
  unreadCache: Map<string, number>;
}

/**
 * A mailbox linked over IMAP: its folders and messages stay on its server, read and changed
 * there; its drafts are the app's until they are sent. Failures to reach the server answer 502.
 */
export function createImapBackend({
  mailboxId,
  account,
  pool,
  drafts,
  onLinkState,
  unreadCache,
}: ImapBackendOptions): MailBackend & {
  attachment(id: string, attachmentId: string): Promise<AttachmentContent | undefined>;
  append(role: MailFolderRole, raw: Buffer, flags: string[]): Promise<string | null>;
  markAnswered(id: string): Promise<void>;
} {
  async function use<T>(work: (client: ImapClient) => Promise<T>): Promise<T> {
    try {
      const result = await pool.use(mailboxId, account, work);
      onLinkState(null);
      return result;
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      const message = imapFailure(error);
      const connectionFailure =
        (error as { authenticationFailed?: boolean }).authenticationFailed ||
        [
          'ENOTFOUND',
          'ECONNREFUSED',
          'ETIMEDOUT',
          'CONNECT_TIMEOUT',
          'CLOSED',
          'NoConnection',
        ].includes((error as { code?: string }).code ?? '');
      if (connectionFailure) onLinkState(message);
      throw new HTTPException(502, { message: `The mailbox's server: ${message}` });
    }
  }

  async function listFolders(client: ImapClient): Promise<ListResponse[]> {
    const listed = await client.list({ statusQuery: { messages: true, unseen: true } });
    return listed.filter(
      (entry) => !entry.flags.has('\\Noselect') && !entry.flags.has('\\NonExistent'),
    );
  }

  function roleOf(entry: ListResponse): MailFolderRole | null {
    if (entry.path.toUpperCase() === 'INBOX') return 'inbox';
    return entry.specialUse ? (SPECIAL_USE_ROLES[entry.specialUse] ?? null) : null;
  }

  /** The server path of a folder (an id or a role); `undefined` for the app's drafts. */
  async function pathOf(client: ImapClient, folder: string): Promise<string | undefined> {
    if (folder === 'drafts' || drafts.folderOf(folder)) return undefined;
    if (isFolderRole(folder)) {
      if (folder === 'inbox') return 'INBOX';
      const entry = (await listFolders(client)).find((candidate) => roleOf(candidate) === folder);
      if (!entry)
        throw new HTTPException(400, { message: `This mailbox has no ${folder} folder.` });
      return entry.path;
    }
    const path = pathOfFolderId(folder);
    if (path === undefined)
      throw new HTTPException(400, { message: 'No such folder in this mailbox.' });
    return path;
  }

  function viewOf(path: string, uidValidity: bigint, message: FetchMessageObject): MessageView {
    const envelope = message.envelope ?? {};
    const flags = message.flags ?? new Set<string>();
    const internal = message.internalDate ? new Date(message.internalDate) : new Date();
    const date = envelope.date ? new Date(envelope.date) : internal;
    const [from] = addresses(envelope.from);
    const [sender] = addresses(envelope.sender);
    return {
      id: imapMessageId(mailboxId, path, uidValidity, message.uid),
      mailboxId,
      createdAt: internal,
      updatedAt: internal,
      data: {
        mailboxId,
        folders: [imapFolderId(path)],
        threadId: null,
        messageId: unbracket(envelope.messageId),
        inReplyTo: messageIdsOf(envelope.inReplyTo)[0] ?? null,
        references: messageIdsOf(header(message.headers, 'references')),
        subject: envelope.subject ?? '',
        from: from ?? null,
        sender: sender && sender.address !== from?.address ? sender : null,
        replyTo: addresses(envelope.replyTo),
        to: addresses(envelope.to),
        cc: addresses(envelope.cc),
        bcc: addresses(envelope.bcc),
        date: (Number.isNaN(date.getTime()) ? internal : date).toISOString(),
        snippet: '',
        size: message.size ?? null,
        seen: flags.has('\\Seen'),
        flagged: flags.has('\\Flagged'),
        answered: flags.has('\\Answered'),
        draft: flags.has('\\Draft'),
        attachments: attachmentsOf(message.bodyStructure),
        authentication: authenticationOfHeader(header(message.headers, 'authentication-results')),
        sentBy: null,
        scheduledAt: null,
        unsubscribe: unsubscribeOf(header(message.headers, 'list-unsubscribe')),
      },
    };
  }

  /** Runs `work` in the message's folder, if the id still names a message there. */
  async function inMessageFolder<T>(
    id: string,
    work: (
      client: ImapClient,
      located: { path: string; uid: number; uidValidity: bigint },
    ) => Promise<T>,
    readOnly = false,
  ): Promise<T | undefined> {
    const parsed = parseImapMessageId(id);
    if (!parsed || parsed.mailboxId !== mailboxId) return undefined;
    return use(async (client) => {
      const lock = await client.getMailboxLock(parsed.path, { readOnly }).catch(() => undefined);
      if (!lock) return undefined;
      try {
        const opened = client.mailbox;
        if (!opened || String(opened.uidValidity) !== parsed.uidValidity) return undefined;
        return await work(client, {
          path: parsed.path,
          uid: parsed.uid,
          uidValidity: opened.uidValidity,
        });
      } finally {
        lock.release();
      }
    });
  }

  async function fetchView(client: ImapClient, path: string, uid: number, uidValidity: bigint) {
    const message = await client.fetchOne(String(uid), FETCH_QUERY, { uid: true });
    return message ? viewOf(path, uidValidity, message) : undefined;
  }

  return {
    async folders() {
      const [server, local] = await Promise.all([use(listFolders), drafts.folders()]);
      const byPath = new Map(server.map((entry) => [entry.path, entry]));
      const folders: MailFolder[] = server.map((entry) => {
        const parent =
          entry.parentPath && byPath.has(entry.parentPath) ? imapFolderId(entry.parentPath) : null;
        return {
          id: imapFolderId(entry.path),
          name: entry.path.toUpperCase() === 'INBOX' ? 'Inbox' : entry.name,
          role: roleOf(entry),
          parentId: parent,
          unread: entry.status?.unseen ?? null,
          total: entry.status?.messages ?? null,
        };
      });
      const inbox = folders.find((folder) => folder.role === 'inbox');
      if (inbox?.unread !== null && inbox?.unread !== undefined)
        unreadCache.set(mailboxId, inbox.unread);
      return [...folders, ...local];
    },

    async createFolder(name, parentId) {
      return use(async (client) => {
        const parentPath = parentId ? await pathOf(client, parentId) : undefined;
        const delimiter = (await listFolders(client))[0]?.delimiter ?? '/';
        const path = parentPath ? `${parentPath}${delimiter}${name}` : name;
        const created = await client.mailboxCreate(path);
        return {
          id: imapFolderId(created.path),
          name,
          role: null,
          parentId: parentPath ? imapFolderId(parentPath) : null,
          unread: 0,
          total: 0,
        };
      });
    },

    async updateFolder({ id, name, parentId }) {
      return use(async (client) => {
        const path = await pathOf(client, id);
        if (!path || path.toUpperCase() === 'INBOX') {
          throw new HTTPException(400, { message: 'This folder cannot be changed.' });
        }
        const entries = await listFolders(client);
        const entry = entries.find((candidate) => candidate.path === path);
        if (!entry) throw new HTTPException(400, { message: 'No such folder in this mailbox.' });
        const delimiter = entry.delimiter || '/';
        const parentPath =
          parentId === undefined
            ? entry.parentPath
            : parentId === null
              ? ''
              : await pathOf(client, parentId);
        const newName = name ?? entry.name;
        const newPath = parentPath ? `${parentPath}${delimiter}${newName}` : newName;
        if (newPath !== path) await client.mailboxRename(path, newPath);
        return {
          id: imapFolderId(newPath),
          name: newName,
          role: roleOf(entry),
          parentId: parentPath ? imapFolderId(parentPath) : null,
          unread: null,
          total: null,
        };
      });
    },

    async deleteFolder(id) {
      await use(async (client) => {
        const path = await pathOf(client, id);
        const entry = (await listFolders(client)).find((candidate) => candidate.path === path);
        if (!path || !entry || roleOf(entry)) {
          throw new HTTPException(400, { message: 'This folder cannot be deleted.' });
        }
        await client.mailboxDelete(path);
      });
    },

    async emptyFolder(id) {
      if (drafts.folderOf(id))
        throw new HTTPException(400, { message: 'Only the trash and the spam can be emptied.' });
      await use(async (client) => {
        const path = await pathOf(client, id);
        const entry = (await listFolders(client)).find((candidate) => candidate.path === path);
        const role = entry ? roleOf(entry) : null;
        if (!path || (role !== 'trash' && role !== 'spam')) {
          throw new HTTPException(400, { message: 'Only the trash and the spam can be emptied.' });
        }
        const lock = await client.getMailboxLock(path);
        try {
          if ((client.mailbox || undefined)?.exists) await client.messageDelete('1:*');
        } finally {
          lock.release();
        }
      });
    },

    async list(query) {
      const folder = query.folder ?? query.search?.folder ?? 'inbox';
      if (folder === 'drafts' || drafts.folderOf(folder)) return drafts.list({ ...query, folder });
      // Conversations are the app's own: an IMAP server keeps none. Another mailbox's folder.
      if (query.thread || (!isFolderRole(folder) && !folder.startsWith('i.'))) return [];
      return use(async (client) => {
        const path = await pathOf(client, folder);
        if (!path) return [];
        const lock = await client.getMailboxLock(path, { readOnly: true }).catch(() => undefined);
        if (!lock) return [];
        try {
          const opened = client.mailbox;
          if (!opened || opened.exists === 0) return [];
          const search = query.search;
          const criteria: SearchObject = {};
          if (query.unread || search?.unread === true) criteria.seen = false;
          if (search?.unread === false) criteria.seen = true;
          if (query.flagged || search?.flagged) criteria.flagged = true;
          if (query.before) criteria.before = new Date(query.before.getTime() + DAY_MS);
          if (search?.before) criteria.before = search.before;
          if (search?.after) criteria.since = search.after;
          if (search?.words.length) criteria.text = search.words.join(' ');
          if (search?.from[0]) criteria.from = search.from.join(' ');
          if (search?.to[0]) criteria.to = search.to.join(' ');
          if (search?.subject[0]) criteria.subject = search.subject.join(' ');
          if (search?.excluded[0]) criteria.not = { text: search.excluded.join(' ') };
          if (Object.keys(criteria).length === 0) criteria.all = true;
          const found = await client.search(criteria, { uid: true });
          if (!found || found.length === 0) return [];
          const uids = [...found]
            .sort((left, right) => right - left)
            .slice(0, query.limit + LOOKAHEAD);
          const fetched = await client.fetchAll(uids.join(','), FETCH_QUERY, { uid: true });
          return fetched
            .map((message) => viewOf(path, opened.uidValidity, message))
            .filter((view) => !query.before || new Date(view.data.date) < (query.before as Date))
            .filter(
              (view) =>
                !search?.hasAttachment || view.data.attachments.some((entry) => !entry.inline),
            )
            .sort((left, right) => right.data.date.localeCompare(left.data.date))
            .slice(0, query.limit);
        } finally {
          lock.release();
        }
      });
    },

    async read(id) {
      if (!parseImapMessageId(id)) return drafts.read(id);
      return inMessageFolder(
        id,
        (client, { path, uid, uidValidity }) => fetchView(client, path, uid, uidValidity),
        true,
      );
    },

    async raw(id) {
      if (!parseImapMessageId(id)) return drafts.raw(id);
      return inMessageFolder(
        id,
        async (client, { uid }) => {
          const download = await client.download(String(uid), undefined, { uid: true });
          if (!('content' in download) || !download.content) return undefined;
          return bytesOf(download.content, MAIL_MAX_MESSAGE_BYTES * 2);
        },
        true,
      );
    },

    async attachment(id, attachmentId) {
      if (!/^[0-9.]+$/.test(attachmentId)) return undefined;
      return inMessageFolder(
        id,
        async (client, { uid, path, uidValidity }) => {
          const view = await fetchView(client, path, uid, uidValidity);
          const summary = view?.data.attachments.find((entry) => entry.id === attachmentId);
          if (!summary) return undefined;
          const download = await client.download(String(uid), attachmentId, { uid: true });
          if (!('content' in download) || !download.content) return undefined;
          return {
            name: summary.name,
            contentType: summary.contentType,
            content: await bytesOf(download.content, MAIL_MAX_MESSAGE_BYTES * 2),
            inline: summary.inline,
          };
        },
        true,
      );
    },

    async update(id, change) {
      if (!parseImapMessageId(id)) return drafts.update(id, change);
      return inMessageFolder(id, async (client, { path, uid, uidValidity }) => {
        const range = String(uid);
        const set = async (flag: string, on: boolean | undefined) => {
          if (on === true) await client.messageFlagsAdd(range, [flag], { uid: true });
          if (on === false) await client.messageFlagsRemove(range, [flag], { uid: true });
        };
        await set('\\Seen', change.seen);
        await set('\\Flagged', change.flagged);
        await set('\\Answered', change.answered);
        if (change.folder !== undefined) {
          const destination = await pathOf(client, change.folder);
          if (!destination)
            throw new HTTPException(400, { message: 'Only drafts lie in the drafts.' });
          if (destination !== path) {
            const moved = await client.messageMove(range, destination, { uid: true });
            const newUid = moved ? moved.uidMap?.get(uid) : undefined;
            if (!moved || newUid === undefined || moved.uidValidity === undefined) {
              // The server gives no new UID (no UIDPLUS): the message is there, its id unknown.
              throw new HTTPException(502, {
                message: "The message moved, but its server doesn't say where to find it.",
              });
            }
            const lock = await client.getMailboxLock(destination, { readOnly: true });
            try {
              return await fetchView(client, destination, newUid, moved.uidValidity);
            } finally {
              lock.release();
            }
          }
        }
        return fetchView(client, path, uid, uidValidity);
      });
    },

    async trash(id) {
      if (!parseImapMessageId(id)) return drafts.trash(id);
      const done = await inMessageFolder(id, async (client, { path, uid }) => {
        const trash = (await listFolders(client)).find((entry) => roleOf(entry) === 'trash');
        if (!trash || trash.path === path) await client.messageDelete(String(uid), { uid: true });
        else await client.messageMove(String(uid), trash.path, { uid: true });
        return true;
      });
      if (!done) throw new HTTPException(404, { message: 'No such message.' });
    },

    async deleteForever(id) {
      if (!parseImapMessageId(id)) return drafts.deleteForever(id);
      const done = await inMessageFolder(id, async (client, { uid }) => {
        await client.messageDelete(String(uid), { uid: true });
        return true;
      });
      if (!done) throw new HTTPException(404, { message: 'No such message.' });
    },

    async unread() {
      return unreadCache.get(mailboxId) ?? null;
    },

    /** Appends a message to the folder playing `role` (the sent one): its id, when known. */
    async append(role, raw, flags) {
      return use(async (client) => {
        const path = await pathOf(client, role).catch(() => undefined);
        if (!path) return null;
        const appended = await client.append(path, raw, flags);
        return appended && appended.uid !== undefined && appended.uidValidity !== undefined
          ? imapMessageId(mailboxId, path, appended.uidValidity, appended.uid)
          : null;
      });
    },

    async markAnswered(id) {
      await this.update(id, { answered: true }).catch(() => undefined);
    },
  };
}
