import type { Readable } from 'node:stream';
import {
  isFolderRole,
  MAIL_MAX_EMAIL_BYTES,
  type MailAddress,
  type MailAttachment,
  type MailFolder,
  type MailFolderDeletion,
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
import type { AttachmentContent } from '../emails/email-parsing';
import {
  authenticationOfHeader,
  isCalendarFile,
  messageIdsOf,
  unsubscribeOf,
} from '../emails/email-parsing';
import { needsReplyOf } from '../emails/needs-reply';
import { folderAt, folderPath, folderPathOf } from '../providers/folder-paths';
import type { EmailView, ListQuery, MailBackend, Moved } from '../providers/mail-backend';
import type { ImapAccount, ImapClient, ImapPool } from './imap-pool';
import { imapFailure } from './imap-pool';

const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const unb64 = (value: string) => Buffer.from(value, 'base64url').toString('utf8');

/** A folder of an IMAP server, as an id: its path. */
export const imapFolderId = (path: string) => `i.${b64(path)}`;
const pathOfFolderId = (id: string) => (id.startsWith('i.') ? unb64(id.slice(2)) : undefined);

/** An email of an IMAP server: its mailbox, its folder, its UID there (and the UIDs' era). */
export const imapEmailId = (
  mailboxId: string,
  path: string,
  uidValidity: bigint | string,
  uid: number,
) => `i.${mailboxId}.${b64(path)}.${uidValidity}.${uid}`;

export function parseImapEmailId(id: string) {
  const [prefix, mailboxId, path, uidValidity, uid] = id.split('.');
  if (prefix !== 'i' || !mailboxId || path === undefined || !uidValidity || !uid) return undefined;
  const number = Number(uid);
  if (!Number.isSafeInteger(number) || number <= 0) return undefined;
  return { mailboxId, path: unb64(path), uidValidity, uid: number };
}

/** The mailbox an email id names, when it is an IMAP one. */
export const imapMailboxOf = (id: string) => parseImapEmailId(id)?.mailboxId;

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
  headers: [
    'references',
    'list-unsubscribe',
    'list-unsubscribe-post',
    'list-id',
    'auto-submitted',
    'precedence',
    'authentication-results',
  ],
};

/** A list over several folders reads at most this many, for at most this long. */
const MAX_FOLDERS = 30;
const LIST_BUDGET_MS = 10_000;
/** A list this short (the bar's) reads the inbox and Sent only, to answer at once. */
const SHORT_LIST = 10;
/** Folders that only repeat the others. */
const REPEATING = ['\\All', '\\Flagged', '\\Important'];
const FIRST_ROLES: readonly (MailFolderRole | null)[] = ['inbox', 'sent', 'archive'];
/** At most this many new emails are taken at one check. */
const NEW_MAX = 50;

const newestFirst = (left: EmailView, right: EmailView) =>
  right.data.date.localeCompare(left.data.date);

const DAY_MS = 24 * 60 * 60 * 1000;
/** How many emails a page looks at beyond its own, to sort them by date. */
const LOOKAHEAD = 50;

const unbracket = (id: string | undefined) => (id ? id.trim().replace(/^<|>$/g, '') : null);

function addresses(list: readonly MessageAddressObject[] | undefined): MailAddress[] {
  return (list ?? [])
    .filter((entry) => entry.address)
    .map((entry) => ({ address: entry.address ?? '', name: entry.name || null }));
}

/** The files of an email's structure: its leaves that aren't its text. */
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
    if (size > limit) throw new HTTPException(413, { message: 'This email is too large.' });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** What a list asks, as the server searches it. */
function criteriaOf(query: ListQuery): SearchObject {
  const search = query.search;
  const criteria: SearchObject = {};
  if (query.unread || search?.unread === true) criteria.seen = false;
  if (search?.unread === false) criteria.seen = true;
  if (query.flagged || search?.flagged) criteria.flagged = true;
  if (query.needsReply) criteria.answered = false;
  if (query.before) criteria.before = new Date(query.before.getTime() + DAY_MS);
  if (search?.before) criteria.before = search.before;
  if (search?.after) criteria.since = search.after;
  if (search?.words.length) criteria.text = search.words.join(' ');
  if (search?.from[0]) criteria.from = search.from.join(' ');
  if (search?.to[0]) criteria.to = search.to.join(' ');
  if (search?.subject[0]) criteria.subject = search.subject.join(' ');
  if (search?.excluded[0]) criteria.not = { text: search.excluded.join(' ') };
  if (query.with) {
    criteria.or = query.with.flatMap((address) => [
      { from: address },
      { to: address },
      { cc: address },
    ]);
  }
  if (Object.keys(criteria).length === 0) criteria.all = true;
  return criteria;
}

export interface ImapBackendOptions {
  mailboxId: string;
  account: () => ImapAccount;
  pool: ImapPool;
  /** What the app keeps of it: its drafts, and those thrown away (its two local folders). */
  local: MailBackend & {
    folderOf(folder: string): { id: string; role: string | null } | undefined;
  };
  /** Called with the sign-in's failure (`refused`: the password's), or `null` once it works. */
  onLinkState: (error: string | null, refused: boolean) => void;
  /** The addresses the mailbox answers at. */
  addresses: () => string[];
  /** When the mailbox unsubscribed from a sender. */
  unsubscribedAt: (sender: string) => Date | null;
  /** Its inbox's unread count, as last seen. */
  unreadCache: Map<string, number>;
}

/**
 * A mailbox linked over IMAP: its folders and emails stay on its server, read and changed
 * there; its drafts are the app's until they are sent, and in the app's own trash once thrown
 * away, shown with the server's. Failures to reach the server answer 502.
 */
export function createImapBackend({
  mailboxId,
  account,
  pool,
  local,
  onLinkState,
  addresses: ownAddresses,
  unsubscribedAt,
  unreadCache,
}: ImapBackendOptions): MailBackend & {
  attachment(id: string, attachmentId: string): Promise<AttachmentContent | undefined>;
  append(role: MailFolderRole, raw: Buffer, flags: string[]): Promise<string | null>;
  markAnswered(id: string): Promise<void>;
  /** What the inbox got since `since`; nothing the first time, or after its UIDs changed. */
  newMail(since: { uidValidity: string; uidNext: number } | null): Promise<{
    uidValidity: string;
    uidNext: number;
    unreadChanged: boolean;
    emails: EmailView[];
  }>;
} {
  async function use<T>(work: (client: ImapClient) => Promise<T>): Promise<T> {
    try {
      const result = await pool.use(mailboxId, account, work);
      onLinkState(null, false);
      return result;
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      const message = imapFailure(error);
      const refused = Boolean((error as { authenticationFailed?: boolean }).authenticationFailed);
      const connectionFailure =
        refused ||
        [
          'ENOTFOUND',
          'ECONNREFUSED',
          'ETIMEDOUT',
          'CONNECT_TIMEOUT',
          'CLOSED',
          'NoConnection',
        ].includes((error as { code?: string }).code ?? '');
      if (connectionFailure) onLinkState(message, refused);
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

  /** The app's own folder an id or a role names, if any: a role `trash` is the server's. */
  const localFolder = (folder: string) =>
    isFolderRole(folder) && folder !== 'drafts' ? undefined : local.folderOf(folder);

  /** The server's folders by path, their names from the top (`name:<path>`). */
  async function pathed(client: ImapClient) {
    return (await listFolders(client)).map((entry) => ({
      id: entry.path,
      name: entry.path.toUpperCase() === 'INBOX' ? 'Inbox' : entry.name,
      parentId: entry.parentPath || null,
      delimiter: entry.delimiter || '/',
    }));
  }

  /** The server path of a folder (an id, a role or `name:<path>`); `undefined` for the app's. */
  async function pathOf(client: ImapClient, folder: string): Promise<string | undefined> {
    if (localFolder(folder)) return undefined;
    if (isFolderRole(folder)) {
      if (folder === 'inbox') return 'INBOX';
      const entry = (await listFolders(client)).find((candidate) => roleOf(candidate) === folder);
      if (!entry)
        throw new HTTPException(400, { message: `This mailbox has no ${folder} folder.` });
      return entry.path;
    }
    const named = folderPathOf(folder);
    const path =
      named === undefined ? pathOfFolderId(folder) : folderAt(await pathed(client), named)?.id;
    if (path === undefined)
      throw new HTTPException(400, { message: 'No such folder in this mailbox.' });
    return path;
  }

  /** Where an email moves to: a `name:<path>` is made when missing, parents first. */
  async function destinationOf(client: ImapClient, folder: string): Promise<string> {
    const named = folderPathOf(folder);
    if (named === undefined) {
      const path = await pathOf(client, folder);
      if (!path) throw new HTTPException(400, { message: 'Only drafts lie in the drafts.' });
      return path;
    }
    const names = named
      .split('/')
      .map((name) => name.trim())
      .filter(Boolean);
    if (names.length === 0) throw new HTTPException(400, { message: 'Which folder?' });
    const known = await pathed(client);
    const delimiter = known[0]?.delimiter ?? '/';
    let parent: string | undefined;
    for (const [index, name] of names.entries()) {
      const found = folderAt(known, names.slice(0, index + 1).join('/'));
      if (found) parent = found.id;
      else {
        const path: string = parent ? `${parent}${delimiter}${name}` : name;
        parent = (await client.mailboxCreate(path)).path;
      }
    }
    return parent as string;
  }

  const serverTrash = async (client: ImapClient) =>
    (await listFolders(client)).find((entry) => roleOf(entry) === 'trash')?.path;

  /** Whether a folder is the trash: the server's, or the app's part of it. */
  async function isTrash(folder: string): Promise<boolean> {
    if (folder === 'trash' || localFolder(folder)?.role === 'trash') return true;
    const path = pathOfFolderId(folder);
    return path !== undefined && path === (await use(serverTrash));
  }

  function viewOf(path: string, uidValidity: bigint, email: FetchMessageObject): EmailView {
    const envelope = email.envelope ?? {};
    const flags = email.flags ?? new Set<string>();
    const internal = email.internalDate ? new Date(email.internalDate) : new Date();
    const date = envelope.date ? new Date(envelope.date) : internal;
    const [from] = addresses(envelope.from);
    const [sender] = addresses(envelope.sender);
    const authentication = authenticationOfHeader(header(email.headers, 'authentication-results'));
    const attachments = attachmentsOf(email.bodyStructure);
    return {
      id: imapEmailId(mailboxId, path, uidValidity, email.uid),
      mailboxId,
      createdAt: internal,
      updatedAt: internal,
      data: {
        mailboxId,
        folders: [imapFolderId(path)],
        threadId: null,
        messageId: unbracket(envelope.messageId),
        inReplyTo: messageIdsOf(envelope.inReplyTo)[0] ?? null,
        references: messageIdsOf(header(email.headers, 'references')),
        subject: envelope.subject ?? '',
        from: from ?? null,
        sender: sender && sender.address !== from?.address ? sender : null,
        replyTo: addresses(envelope.replyTo),
        to: addresses(envelope.to),
        cc: addresses(envelope.cc),
        bcc: addresses(envelope.bcc),
        date: (Number.isNaN(date.getTime()) ? internal : date).toISOString(),
        snippet: '',
        size: email.size ?? null,
        unread: !flags.has('\\Seen'),
        flagged: flags.has('\\Flagged'),
        answered: flags.has('\\Answered'),
        draft: flags.has('\\Draft'),
        attachments,
        authentication,
        sentBy: null,
        sending: null,
        delivery: null,
        needsReply:
          !flags.has('\\Answered') &&
          !flags.has('\\Draft') &&
          needsReplyOf({
            from: from ?? null,
            to: addresses(envelope.to),
            addresses: ownAddresses(),
            listId: header(email.headers, 'list-id'),
            listUnsubscribe: header(email.headers, 'list-unsubscribe'),
            autoSubmitted: header(email.headers, 'auto-submitted'),
            precedence: header(email.headers, 'precedence'),
          }),
        invitation: attachments.some(isCalendarFile),
        sendError: null,
        unsubscribe: unsubscribeOf(
          header(email.headers, 'list-unsubscribe'),
          header(email.headers, 'list-unsubscribe-post'),
          authentication,
        ),
        unsubscribedAt: from ? (unsubscribedAt(from.address)?.toISOString() ?? null) : null,
      },
    };
  }

  /** Only the inbox and the person's own folders hold emails still to answer. */
  async function settled(client: ImapClient, path: string, views: EmailView[]) {
    if (path === 'INBOX' || !views.some((view) => view.data.needsReply)) return views;
    const entry = (await listFolders(client)).find((candidate) => candidate.path === path);
    if (entry && roleOf(entry)) for (const view of views) view.data.needsReply = false;
    return views;
  }

  /** Runs `work` in the email's folder, if the id still names an email there. */
  async function inEmailFolder<T>(
    id: string,
    work: (
      client: ImapClient,
      located: { path: string; uid: number; uidValidity: bigint },
    ) => Promise<T>,
    readOnly = false,
  ): Promise<T | undefined> {
    const parsed = parseImapEmailId(id);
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
    const email = await client.fetchOne(String(uid), FETCH_QUERY, { uid: true });
    if (!email) return undefined;
    const [view] = await settled(client, path, [viewOf(path, uidValidity, email)]);
    return view;
  }

  /** Moves one email of the open folder: its id where it went, when the server says. */
  async function moveOpen(client: ImapClient, uid: number, destination: string): Promise<Moved> {
    const moved = await client.messageMove(String(uid), destination, { uid: true });
    if (!moved) throw new HTTPException(502, { message: 'The server did not move the email.' });
    const newUid = moved.uidMap?.get(uid);
    return {
      id:
        newUid === undefined || moved.uidValidity === undefined
          ? null
          : imapEmailId(mailboxId, destination, moved.uidValidity, newUid),
    };
  }

  /** `work` on a server email's move: 404 when the id names none any more. */
  async function movingEmail(
    id: string,
    work: (client: ImapClient, located: { path: string; uid: number }) => Promise<Moved | null>,
  ): Promise<Moved | null> {
    const done = await inEmailFolder(id, async (client, located) => ({
      moved: await work(client, located),
    }));
    if (!done) throw new HTTPException(404, { message: 'No such email.' });
    return done.moved;
  }

  /** A folder's emails on the server, newest first. */
  async function listPath(client: ImapClient, path: string, query: ListQuery) {
    const lock = await client.getMailboxLock(path, { readOnly: true }).catch(() => undefined);
    if (!lock) return [];
    try {
      const opened = client.mailbox;
      if (!opened || opened.exists === 0) return [];
      const search = query.search;
      const found = await client.search(criteriaOf(query), { uid: true });
      if (!found || found.length === 0) return [];
      const uids = [...found].sort((left, right) => right - left).slice(0, query.limit + LOOKAHEAD);
      const fetched = await client.fetchAll(uids.join(','), FETCH_QUERY, { uid: true });
      const views = fetched.map((email) => viewOf(path, opened.uidValidity, email));
      return (await settled(client, path, views))
        .filter((view) => !query.needsReply || view.data.needsReply)
        .filter((view) => !query.before || new Date(view.data.date) < (query.before as Date))
        .filter(
          (view) =>
            !(search?.hasAttachment || query.attachments) ||
            view.data.attachments.some((entry) => !entry.inline),
        )
        .sort(newestFirst)
        .slice(0, query.limit);
    } finally {
      lock.release();
    }
  }

  /** A list without a folder: the inbox, Sent, Archive, then the others, with what time allows. */
  async function listEverywhere(client: ImapClient, query: ListQuery): Promise<EmailView[]> {
    const anywhere = query.search?.folder === 'anywhere';
    const rank = (entry: ListResponse) => {
      const index = FIRST_ROLES.indexOf(roleOf(entry));
      return index < 0 ? FIRST_ROLES.length : index;
    };
    const entries = (await listFolders(client))
      .filter(
        (entry) =>
          !REPEATING.some((use) => entry.specialUse === use || entry.flags.has(use)) &&
          (anywhere || !['trash', 'spam'].includes(roleOf(entry) ?? '')),
      )
      .filter(
        (entry) => query.limit > SHORT_LIST || ['inbox', 'sent'].includes(roleOf(entry) ?? ''),
      )
      .sort((left, right) => rank(left) - rank(right))
      .slice(0, MAX_FOLDERS);
    const started = Date.now();
    const views: EmailView[] = [];
    for (const entry of entries) {
      if (Date.now() - started > LIST_BUDGET_MS) break;
      views.push(...(await listPath(client, entry.path, query)));
    }
    return views;
  }

  return {
    async folders() {
      const [server, kept] = await Promise.all([use(listFolders), local.folders()]);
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
      // The app's part of the trash shows in the server's, when it has one.
      const trash = folders.find((folder) => folder.role === 'trash');
      const shown = kept.filter((folder) => !(trash && folder.role === 'trash'));
      const thrown = kept.find((folder) => folder.role === 'trash');
      if (trash && thrown) {
        if (trash.total !== null) trash.total += thrown.total ?? 0;
        if (trash.unread !== null) trash.unread += thrown.unread ?? 0;
      }
      return [...folders, ...shown];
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
      return use(async (client) => {
        const path = await pathOf(client, id);
        const entries = await listFolders(client);
        const entry = entries.find((candidate) => candidate.path === path);
        if (!path || !entry || roleOf(entry)) {
          throw new HTTPException(400, { message: 'This folder cannot be deleted.' });
        }
        const delimiter = entry.delimiter || '/';
        const doomed = entries
          .filter(
            (candidate) =>
              candidate.path === path || candidate.path.startsWith(`${path}${delimiter}`),
          )
          .sort((left, right) => left.path.localeCompare(right.path));
        if (doomed.some((candidate) => roleOf(candidate))) {
          throw new HTTPException(400, { message: 'This folder cannot be deleted.' });
        }
        const trash = entries.find((candidate) => roleOf(candidate) === 'trash');
        if (!trash) throw new HTTPException(409, { message: 'This mailbox has no trash.' });
        const paths = await pathed(client);
        // Every email leaves first: a server deletes a folder with what it holds.
        const folders: MailFolderDeletion['folders'] = [];
        for (const folder of doomed) {
          const lock = await client.getMailboxLock(folder.path);
          try {
            let emails: string[] = [];
            if ((client.mailbox || undefined)?.exists) {
              const moved = await client.messageMove('1:*', trash.path);
              if (!moved) {
                throw new HTTPException(502, { message: 'The server did not move the emails.' });
              }
              const { uidValidity, uidMap } = moved;
              if (uidValidity !== undefined && uidMap) {
                emails = [...uidMap.values()].map((uid) =>
                  imapEmailId(mailboxId, trash.path, uidValidity, uid),
                );
              }
            }
            const named = paths.find((candidate) => candidate.id === folder.path);
            folders.push({ path: named ? folderPath(named, paths) : folder.name, emails });
          } finally {
            lock.release();
          }
        }
        for (const folder of [...doomed].reverse()) await client.mailboxDelete(folder.path);
        return { folders };
      });
    },

    async emptyFolder(id) {
      const trash = await isTrash(id);
      if (localFolder(id)?.role === 'drafts') {
        throw new HTTPException(400, { message: 'Only the trash and the spam can be emptied.' });
      }
      if (trash) await local.emptyFolder('trash');
      await use(async (client) => {
        const path = trash ? await serverTrash(client) : await pathOf(client, id);
        const entry = (await listFolders(client)).find((candidate) => candidate.path === path);
        const role = entry ? roleOf(entry) : null;
        if (trash && !path) return;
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
      // What is on its way is the app's: an IMAP server holds none.
      if (query.sending) return local.list(query);
      // Conversations are the app's own: an IMAP server keeps none.
      if (query.thread) return [];
      const searched = query.search?.folder;
      const folder = query.folder ?? (searched === 'anywhere' ? undefined : searched);
      if (folder === undefined) {
        const [server, thrown] = await Promise.all([
          use((client) => listEverywhere(client, query)),
          searched === 'anywhere' ? local.list({ ...query, folder: 'trash' }) : [],
        ]);
        return [...server, ...thrown].sort(newestFirst).slice(0, query.limit);
      }
      if (localFolder(folder)?.role === 'drafts') return local.list({ ...query, folder });
      const trash = await isTrash(folder);
      const thrown = trash ? await local.list({ ...query, folder: 'trash' }) : [];
      // Another mailbox's folder.
      const known =
        isFolderRole(folder) || folder.startsWith('i.') || folderPathOf(folder) !== undefined;
      if (!known) return thrown;
      const server = await use(async (client) => {
        const path = trash
          ? await serverTrash(client)
          : await pathOf(client, folder).catch((error: unknown) => {
              // A mailbox without that folder holds nothing of it.
              if (error instanceof HTTPException) return undefined;
              throw error;
            });
        return path ? listPath(client, path, query) : [];
      });
      return [...server, ...thrown].sort(newestFirst).slice(0, query.limit);
    },

    async entries(folder) {
      if (localFolder(folder)?.role === 'drafts') return local.entries(folder);
      const trash = await isTrash(folder);
      const thrown = trash ? await local.entries('trash') : [];
      const server = await use(async (client) => {
        const path = trash ? await serverTrash(client) : await pathOf(client, folder);
        if (!path) return [];
        const lock = await client.getMailboxLock(path, { readOnly: true });
        try {
          const opened = client.mailbox;
          if (!opened || opened.exists === 0) return [];
          const fetched = await client.fetchAll('1:*', {
            uid: true,
            envelope: true,
            internalDate: true,
            size: true,
          });
          return fetched.map(({ uid, envelope, internalDate, size }) => ({
            id: imapEmailId(mailboxId, path, opened.uidValidity, uid),
            date: new Date(envelope?.date ?? internalDate ?? 0),
            subject: envelope?.subject ?? '',
            size: size ?? 0,
          }));
        } finally {
          lock.release();
        }
      });
      return [...server, ...thrown];
    },

    async newMail(since) {
      return use(async (client) => {
        const status = await client.status('INBOX', {
          uidNext: true,
          uidValidity: true,
          unseen: true,
        });
        if (!status) throw new HTTPException(502, { message: 'The server has no inbox to read.' });
        const unreadChanged =
          status.unseen !== undefined && unreadCache.get(mailboxId) !== status.unseen;
        if (status.unseen !== undefined) unreadCache.set(mailboxId, status.unseen);
        const state = {
          uidValidity: String(status.uidValidity),
          uidNext: status.uidNext ?? 1,
          unreadChanged,
        };
        if (since?.uidValidity !== state.uidValidity || state.uidNext <= since.uidNext)
          return { ...state, emails: [] };
        const lock = await client.getMailboxLock('INBOX', { readOnly: true });
        try {
          const opened = client.mailbox;
          if (!opened || opened.exists === 0) return { ...state, emails: [] };
          const fetched = await client.fetchAll(`${since.uidNext}:*`, FETCH_QUERY, { uid: true });
          const emails = fetched
            // `*` names the last email even when none is new.
            .filter((email) => email.uid >= since.uidNext)
            .slice(-NEW_MAX)
            .map((email) => viewOf('INBOX', opened.uidValidity, email));
          return { ...state, emails };
        } finally {
          lock.release();
        }
      });
    },

    async read(id) {
      if (!parseImapEmailId(id)) return local.read(id);
      return inEmailFolder(
        id,
        (client, { path, uid, uidValidity }) => fetchView(client, path, uid, uidValidity),
        true,
      );
    },

    async raw(id) {
      if (!parseImapEmailId(id)) return local.raw(id);
      return inEmailFolder(
        id,
        async (client, { uid }) => {
          const download = await client.download(String(uid), undefined, { uid: true });
          if (!('content' in download) || !download.content) return undefined;
          return bytesOf(download.content, MAIL_MAX_EMAIL_BYTES * 2);
        },
        true,
      );
    },

    async attachment(id, attachmentId) {
      if (!/^[0-9.]+$/.test(attachmentId)) return undefined;
      return inEmailFolder(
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
            content: await bytesOf(download.content, MAIL_MAX_EMAIL_BYTES * 2),
            inline: summary.inline,
          };
        },
        true,
      );
    },

    async update(id, change) {
      if (!parseImapEmailId(id)) return local.update(id, change);
      return inEmailFolder(id, async (client, { path, uid, uidValidity }) => {
        const range = String(uid);
        const set = async (flag: string, on: boolean | undefined) => {
          if (on === true) await client.messageFlagsAdd(range, [flag], { uid: true });
          if (on === false) await client.messageFlagsRemove(range, [flag], { uid: true });
        };
        await set('\\Seen', change.seen);
        await set('\\Flagged', change.flagged);
        await set('\\Answered', change.answered);
        return fetchView(client, path, uid, uidValidity);
      });
    },

    async move(id, folder) {
      if (!parseImapEmailId(id)) return local.move(id, folder);
      return movingEmail(id, async (client, { path, uid }) => {
        const destination = await destinationOf(client, folder);
        if (destination === path) return null;
        // Making a folder leaves the email's selected: it is still the one open.
        return moveOpen(client, uid, destination);
      });
    },

    async trash(id) {
      if (!parseImapEmailId(id)) return local.trash(id);
      return movingEmail(id, async (client, { path, uid }) => {
        // A server without a trash gets one: nothing thrown away is lost.
        const trash = (await serverTrash(client)) ?? (await client.mailboxCreate('Trash')).path;
        return trash === path ? null : moveOpen(client, uid, trash);
      });
    },

    async restore(id, folder) {
      if (!parseImapEmailId(id)) return local.restore(id, folder);
      return movingEmail(id, async (client, { path, uid }) => {
        const aside = (await listFolders(client)).some(
          (entry) => entry.path === path && ['trash', 'spam'].includes(roleOf(entry) ?? ''),
        );
        if (!aside) return null;
        const destination = await destinationOf(client, folder ?? 'inbox');
        return destination === path ? null : moveOpen(client, uid, destination);
      });
    },

    async markRead(folder) {
      const kept = localFolder(folder);
      if (kept) return local.markRead(kept.id);
      const thrown = (await isTrash(folder)) ? await local.markRead('trash') : [];
      const server = await use(async (client) => {
        const path = await pathOf(client, folder);
        if (!path) return [];
        const lock = await client.getMailboxLock(path);
        try {
          const opened = client.mailbox;
          if (!opened || opened.exists === 0) return [];
          const uids = (await client.search({ seen: false }, { uid: true })) || [];
          if (uids.length === 0) return [];
          await client.messageFlagsAdd(uids.join(','), ['\\Seen'], { uid: true });
          return uids.map((uid) => imapEmailId(mailboxId, path, opened.uidValidity, uid));
        } finally {
          lock.release();
        }
      });
      return [...server, ...thrown];
    },

    async deleteForever(id) {
      if (!parseImapEmailId(id)) return local.deleteForever(id);
      const done = await inEmailFolder(id, async (client, { uid }) => {
        await client.messageDelete(String(uid), { uid: true });
        return true;
      });
      if (!done) throw new HTTPException(404, { message: 'No such email.' });
    },

    async unread() {
      return unreadCache.get(mailboxId) ?? null;
    },

    /** Appends an email to the folder playing `role` (the sent one): its id, when known. */
    async append(role, raw, flags) {
      return use(async (client) => {
        const path = await pathOf(client, role).catch(() => undefined);
        if (!path) return null;
        const appended = await client.append(path, raw, flags);
        return appended && appended.uid !== undefined && appended.uidValidity !== undefined
          ? imapEmailId(mailboxId, path, appended.uidValidity, appended.uid)
          : null;
      });
    },

    async markAnswered(id) {
      await this.update(id, { answered: true }).catch(() => undefined);
    },
  };
}
