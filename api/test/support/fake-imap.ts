import { Readable } from 'node:stream';
import type { ImapAccount, ImapClient, ImapConnector } from '../../src/modules/imap/imap-pool';

/*
 * An IMAP server in memory, as much of imapflow's client as the app uses: folders, messages
 * with their flags and UIDs, search, move. It behaves as servers do with UIDs: a moved message
 * gets a new one, said back only with UIDPLUS.
 */

export interface FakeMessage {
  uid: number;
  flags: Set<string>;
  subject: string;
  from: string;
  to: string[];
  cc: string[];
  date: Date;
  messageId: string;
  /** Header lines beyond the envelope's. */
  headers: string[];
  body: string;
}

export type FakeMessageInput = Partial<Omit<FakeMessage, 'uid' | 'flags'>> & { flags?: string[] };

interface FakeFolder {
  specialUse: string | undefined;
  uidValidity: bigint;
  uidNext: number;
  messages: FakeMessage[];
}

export interface FakeImapOptions {
  /** The server says where a moved message went (`COPYUID`). */
  uidplus?: boolean;
  /** Its folders besides the inbox, by path, with their special use. */
  folders?: Record<string, string | undefined>;
}

const DEFAULT_FOLDERS = {
  Sent: '\\Sent',
  Trash: '\\Trash',
  Junk: '\\Junk',
  Archive: '\\Archive',
};

const addresses = (list: readonly string[]) => list.map((address) => ({ address, name: '' }));

export function createFakeImap({
  uidplus = true,
  folders: initial = DEFAULT_FOLDERS,
}: FakeImapOptions = {}) {
  const folders = new Map<string, FakeFolder>();
  let eras = 0;
  let count = 0;
  const state = { refuses: false, connections: 0 };

  function createFolder(path: string, specialUse?: string): FakeFolder {
    eras += 1;
    const folder: FakeFolder = {
      specialUse,
      uidValidity: BigInt(eras),
      uidNext: 1,
      messages: [],
    };
    folders.set(path, folder);
    return folder;
  }
  createFolder('INBOX');
  for (const [path, specialUse] of Object.entries(initial)) createFolder(path, specialUse);

  function folderOf(path: string): FakeFolder {
    const folder = folders.get(path);
    if (!folder) throw new Error(`No folder ${path}`);
    return folder;
  }

  function add(path: string, message: FakeMessageInput = {}): number {
    const folder = folderOf(path);
    count += 1;
    const uid = folder.uidNext;
    folder.uidNext += 1;
    folder.messages.push({
      subject: `Message ${count}`,
      from: 'someone@elsewhere.net',
      to: ['ada@linked.test'],
      cc: [],
      date: new Date(Date.UTC(2026, 11, 1, 0, count)),
      messageId: `<${count}@elsewhere.net>`,
      headers: [],
      body: 'Hello',
      ...message,
      uid,
      flags: new Set(message.flags),
    });
    return uid;
  }

  const rawOf = (message: FakeMessage) =>
    Buffer.from(
      [
        `From: ${message.from}`,
        `To: ${message.to.join(', ')}`,
        `Subject: ${message.subject}`,
        `Message-ID: ${message.messageId}`,
        `Date: ${message.date.toUTCString()}`,
        ...message.headers,
        '',
        message.body,
        '',
      ].join('\r\n'),
    );

  const contentTypeOf = (message: FakeMessage) =>
    message.headers
      .find((line) => line.startsWith('Content-Type: '))
      ?.slice('Content-Type: '.length)
      .split(';')[0] ?? 'text/plain';

  const fetched = (message: FakeMessage) => ({
    uid: message.uid,
    flags: new Set(message.flags),
    envelope: {
      subject: message.subject,
      from: addresses([message.from]),
      to: addresses(message.to),
      cc: addresses(message.cc),
      date: message.date,
      messageId: message.messageId,
    },
    internalDate: message.date,
    size: rawOf(message).length,
    bodyStructure: { type: contentTypeOf(message), part: '1' },
    headers: Buffer.from(message.headers.join('\r\n')),
  });

  type Criteria = Record<string, unknown>;

  function matches(message: FakeMessage, criteria: Criteria): boolean {
    const has = (haystack: string, needle: unknown) =>
      haystack.toLowerCase().includes(String(needle).toLowerCase());
    return Object.entries(criteria).every(([key, value]) => {
      switch (key) {
        case 'all':
          return true;
        case 'seen':
          return message.flags.has('\\Seen') === value;
        case 'answered':
          return message.flags.has('\\Answered') === value;
        case 'flagged':
          return message.flags.has('\\Flagged') === value;
        case 'from':
          return has(message.from, value);
        case 'to':
          return has(message.to.join(' '), value);
        case 'cc':
          return has(message.cc.join(' '), value);
        case 'subject':
          return has(message.subject, value);
        case 'text':
          return has(`${message.subject} ${message.from} ${message.body}`, value);
        case 'not':
          return !matches(message, value as Criteria);
        case 'or':
          return (value as Criteria[]).some((entry) => matches(message, entry));
        case 'before':
          return message.date < new Date(value as string);
        case 'since':
          return message.date >= new Date(value as string);
        default:
          throw new Error(`The fake server doesn't search ${key}`);
      }
    });
  }

  function createClient(): ImapClient {
    let selected: string | undefined;
    const current = () => {
      if (!selected) throw new Error('No mailbox selected');
      return folderOf(selected);
    };
    const inRange = (range: string) => {
      const folder = current();
      if (range === '1:*') return [...folder.messages];
      const uids = new Set(range.split(',').map(Number));
      return folder.messages.filter((message) => uids.has(message.uid));
    };
    const client = {
      usable: true,
      on: () => client,
      logout: async () => {},
      close: () => {},
      get mailbox() {
        if (!selected) return false;
        const folder = current();
        return { uidValidity: folder.uidValidity, exists: folder.messages.length };
      },
      async list() {
        return [...folders].map(([path, folder]) => {
          const parts = path.split('/');
          return {
            path,
            name: parts.at(-1) ?? path,
            parentPath: parts.slice(0, -1).join('/'),
            delimiter: '/',
            flags: new Set<string>(),
            specialUse: folder.specialUse,
            status: {
              messages: folder.messages.length,
              unseen: folder.messages.filter((message) => !message.flags.has('\\Seen')).length,
            },
          };
        });
      },
      async getMailboxLock(path: string) {
        folderOf(path);
        selected = path;
        return { release: () => {} };
      },
      async status(path: string) {
        const folder = folderOf(path);
        return {
          messages: folder.messages.length,
          uidNext: folder.uidNext,
          uidValidity: folder.uidValidity,
          unseen: folder.messages.filter((message) => !message.flags.has('\\Seen')).length,
        };
      },
      async search(criteria: Criteria) {
        return current()
          .messages.filter((message) => matches(message, criteria))
          .map((message) => message.uid);
      },
      async fetchAll(range: string) {
        const [from, end] = range.split(':');
        const found =
          end === '*'
            ? current().messages.filter((message) => message.uid >= Number(from))
            : inRange(range);
        return found.map(fetched);
      },
      async fetchOne(uid: string) {
        const [message] = inRange(uid);
        return message ? fetched(message) : false;
      },
      async download(uid: string) {
        const [message] = inRange(uid);
        return message ? { content: Readable.from([rawOf(message)]) } : {};
      },
      async messageFlagsAdd(range: string, flags: string[]) {
        for (const message of inRange(range)) for (const flag of flags) message.flags.add(flag);
        return true;
      },
      async messageFlagsRemove(range: string, flags: string[]) {
        for (const message of inRange(range)) for (const flag of flags) message.flags.delete(flag);
        return true;
      },
      async messageMove(range: string, destination: string) {
        const target = folderOf(destination);
        const moved = inRange(range);
        const source = current();
        source.messages = source.messages.filter((message) => !moved.includes(message));
        const uidMap = new Map<number, number>();
        for (const message of moved) {
          uidMap.set(message.uid, target.uidNext);
          target.messages.push({ ...message, uid: target.uidNext });
          target.uidNext += 1;
        }
        return uidplus ? { uidValidity: target.uidValidity, uidMap } : {};
      },
      async messageDelete(range: string) {
        const doomed = inRange(range);
        current().messages = current().messages.filter((message) => !doomed.includes(message));
        return true;
      },
      async mailboxCreate(path: string) {
        createFolder(path, path === 'Trash' ? '\\Trash' : undefined);
        return { path };
      },
      async mailboxRename(path: string, newPath: string) {
        folders.set(newPath, folderOf(path));
        folders.delete(path);
        return { path, newPath };
      },
      async mailboxDelete(path: string) {
        folderOf(path);
        folders.delete(path);
        if (selected === path) selected = undefined;
        return { path };
      },
      async append(path: string, _raw: Buffer, flags: string[]) {
        const uid = add(path, { flags });
        return { uid, uidValidity: folderOf(path).uidValidity };
      },
    };
    return client as unknown as ImapClient;
  }

  const connect: ImapConnector = async (_account: ImapAccount) => {
    state.connections += 1;
    if (state.refuses) {
      throw Object.assign(new Error('Refused'), { authenticationFailed: true });
    }
    return createClient();
  };

  return {
    connect,
    add,
    createFolder,
    state,
    paths: () => [...folders.keys()],
    subjects: (path: string) => folderOf(path).messages.map((message) => message.subject),
    message: (path: string, subject: string) =>
      folderOf(path).messages.find((message) => message.subject === subject),
  };
}

export type FakeImap = ReturnType<typeof createFakeImap>;
