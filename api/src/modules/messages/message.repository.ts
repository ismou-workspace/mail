import { randomUUID } from 'node:crypto';
import {
  isFolderRole,
  type MailFolder,
  type MailFolderRole,
  type MailSearch,
} from '@ismou-workspace/mail-contracts';
import { and, desc, eq, inArray, isNotNull, lt, notInArray, type SQL, sql } from 'drizzle-orm';
import type { MailDatabase } from '../../database/mail-database';
import { mailboxes } from '../mailboxes/mailbox.entity';
import type { MessageStore } from '../store/message-store';
import { folders, messages } from './message.entity';
import type { MessageSummary } from './message-parsing';

export type FolderRow = typeof folders.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;

/** The folders a hosted mailbox starts with, in the order shown. */
export const DEFAULT_FOLDERS: readonly { role: MailFolderRole; name: string }[] = [
  { role: 'inbox', name: 'Inbox' },
  { role: 'drafts', name: 'Drafts' },
  { role: 'sent', name: 'Sent' },
  { role: 'archive', name: 'Archive' },
  { role: 'spam', name: 'Spam' },
  { role: 'trash', name: 'Trash' },
];

/** Where messages leave lists by default: they show only when asked for. */
const SET_ASIDE_ROLES: readonly MailFolderRole[] = ['trash', 'spam'];

export interface StoredMessageInput {
  mailboxId: string;
  folderId: string;
  raw: Uint8Array;
  summary: MessageSummary;
  seen?: boolean;
  flagged?: boolean;
  answered?: boolean;
  draft?: boolean;
  sentBy?: string | null;
  /** When it was received: its date when its own is missing. */
  receivedAt?: Date;
  /** A draft's links. */
  replyToMessage?: string | null;
  forwardOf?: string | null;
  /** Kept instead of a new id (a draft saved again keeps its id). */
  id?: string;
}

export interface MessageQuery {
  mailboxIds: readonly string[];
  /** A folder id, or a role. */
  folder?: string;
  search?: MailSearch;
  thread?: string;
  before?: Date;
  limit: number;
  unread?: boolean;
  flagged?: boolean;
}

/** An FTS5 string: quoted, its quotes doubled. */
const quote = (word: string) => `"${word.replace(/"/g, '""')}"`;
const prefix = (word: string) => `${quote(word)}*`;

function ftsQuery(search: MailSearch): string | null {
  const terms = [
    ...search.words.map(prefix),
    ...search.from.map((word) => `sender : ${prefix(word)}`),
    ...search.to.map((word) => `recipients : ${prefix(word)}`),
    ...search.subject.map((word) => `subject : ${prefix(word)}`),
  ];
  return terms.length > 0 ? terms.join(' AND ') : null;
}

const addressText = (addresses: readonly ({ address: string; name: string | null } | null)[]) =>
  addresses
    .filter((entry) => entry !== null)
    .map((entry) => `${entry.name ?? ''} ${entry.address}`)
    .join(' ');

/**
 * The folders and messages the app keeps (hosted mailboxes, and linked ones' drafts): rows
 * for lists and search, bytes in the store. A message's id names its bytes.
 */
export function createMessageRepository(database: MailDatabase, store: MessageStore) {
  function folderRows(mailboxId: string): FolderRow[] {
    return database.select().from(folders).where(eq(folders.mailboxId, mailboxId)).all();
  }

  function folderByRole(mailboxId: string, role: MailFolderRole): FolderRow | undefined {
    return database
      .select()
      .from(folders)
      .where(and(eq(folders.mailboxId, mailboxId), eq(folders.role, role)))
      .get();
  }

  /** A folder of these mailboxes, by id or role: the ids it names. */
  function folderIds(mailboxIds: readonly string[], folder: string): string[] {
    const condition = isFolderRole(folder)
      ? and(inArray(folders.mailboxId, [...mailboxIds]), eq(folders.role, folder))
      : and(inArray(folders.mailboxId, [...mailboxIds]), eq(folders.id, folder));
    return database
      .select({ id: folders.id })
      .from(folders)
      .where(condition)
      .all()
      .map(({ id }) => id);
  }

  function setAsideIds(mailboxIds: readonly string[]): string[] {
    return database
      .select({ id: folders.id })
      .from(folders)
      .where(
        and(
          inArray(folders.mailboxId, [...mailboxIds]),
          inArray(folders.role, [...SET_ASIDE_ROLES]),
        ),
      )
      .all()
      .map(({ id }) => id);
  }

  function changeUsage(mailboxId: string, bytes: number) {
    database
      .update(mailboxes)
      .set({ usedBytes: sql`max(0, ${mailboxes.usedBytes} + ${bytes})` })
      .where(eq(mailboxes.id, mailboxId))
      .run();
  }

  /** The conversation a message belongs to: that of a message it answers or refers to. */
  function threadOf(mailboxId: string, summary: MessageSummary): string {
    const related = [summary.inReplyTo, ...summary.references].filter(
      (id): id is string => id !== null,
    );
    if (related.length > 0) {
      const found = database
        .select({ threadId: messages.threadId })
        .from(messages)
        .where(and(eq(messages.mailboxId, mailboxId), inArray(messages.messageId, related)))
        .get();
      if (found) return found.threadId;
    }
    // A message others already answered (they came first): their conversation.
    if (summary.messageId) {
      const answer = database
        .select({ threadId: messages.threadId })
        .from(messages)
        .where(and(eq(messages.mailboxId, mailboxId), eq(messages.inReplyTo, summary.messageId)))
        .get();
      if (answer) return answer.threadId;
    }
    return randomUUID();
  }

  function index(row: MessageRow, text: string) {
    database.run(sql`DELETE FROM message_search WHERE message_id = ${row.id}`);
    database.run(sql`INSERT INTO message_search (message_id, mailbox_id, subject, sender, recipients, body)
      VALUES (${row.id}, ${row.mailboxId}, ${row.subject}, ${addressText([row.from, row.sender])},
        ${addressText([...row.to, ...row.cc, ...row.bcc])}, ${text})`);
  }

  function find(id: string): MessageRow | undefined {
    return database.select().from(messages).where(eq(messages.id, id)).get();
  }

  return {
    folderRows,
    folderByRole,
    findFolder(id: string): FolderRow | undefined {
      return database.select().from(folders).where(eq(folders.id, id)).get();
    },

    /** The mailbox's folders with their counts, its default ones first. */
    folders(mailboxId: string): MailFolder[] {
      const counts = new Map(
        database
          .select({
            folderId: messages.folderId,
            total: sql<number>`count(*)`,
            unread: sql<number>`sum(case when ${messages.seen} then 0 else 1 end)`,
          })
          .from(messages)
          .where(eq(messages.mailboxId, mailboxId))
          .groupBy(messages.folderId)
          .all()
          .map((entry) => [entry.folderId, entry]),
      );
      const order = (row: FolderRow) =>
        row.role
          ? DEFAULT_FOLDERS.findIndex((entry) => entry.role === row.role)
          : DEFAULT_FOLDERS.length;
      return folderRows(mailboxId)
        .sort((left, right) => order(left) - order(right) || left.name.localeCompare(right.name))
        .map((row) => ({
          id: row.id,
          name: row.name,
          role: row.role,
          parentId: row.parentId,
          unread: Number(counts.get(row.id)?.unread ?? 0),
          total: Number(counts.get(row.id)?.total ?? 0),
        }));
    },

    createFolders(
      mailboxId: string,
      entries: readonly { role: MailFolderRole | null; name: string }[],
    ) {
      const at = new Date();
      for (const entry of entries) {
        database
          .insert(folders)
          .values({
            id: randomUUID(),
            mailboxId,
            name: entry.name,
            role: entry.role,
            parentId: null,
            createdAt: at,
          })
          .run();
      }
    },

    createFolder(mailboxId: string, name: string, parentId: string | null): FolderRow {
      const row: FolderRow = {
        id: randomUUID(),
        mailboxId,
        name,
        role: null,
        parentId,
        createdAt: new Date(),
      };
      database.insert(folders).values(row).run();
      return row;
    },

    updateFolder(id: string, change: { name?: string; parentId?: string | null }) {
      database.update(folders).set(change).where(eq(folders.id, id)).run();
    },

    /** Deletes a folder (and those within it): their messages go to `trashId`. */
    deleteFolder(id: string, trashId: string) {
      const row = database.select().from(folders).where(eq(folders.id, id)).get();
      if (!row) return;
      const all = folderRows(row.mailboxId);
      const doomed = new Set([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const folder of all) {
          if (folder.parentId && doomed.has(folder.parentId) && !doomed.has(folder.id)) {
            doomed.add(folder.id);
            grew = true;
          }
        }
      }
      const at = new Date();
      database
        .update(messages)
        .set({ folderId: trashId, previousFolderId: null, trashedAt: at, updatedAt: at })
        .where(inArray(messages.folderId, [...doomed]))
        .run();
      database
        .delete(folders)
        .where(inArray(folders.id, [...doomed]))
        .run();
    },

    /** Stores a message: its bytes, its row, its words. */
    async insert(input: StoredMessageInput): Promise<MessageRow> {
      const id = input.id ?? randomUUID();
      await store.write(id, input.raw);
      const at = new Date();
      const { summary } = input;
      const row: MessageRow = {
        id,
        mailboxId: input.mailboxId,
        folderId: input.folderId,
        previousFolderId: null,
        threadId: threadOf(input.mailboxId, summary),
        messageId: summary.messageId,
        inReplyTo: summary.inReplyTo,
        references: summary.references,
        subject: summary.subject,
        from: summary.from,
        sender: summary.sender,
        replyTo: summary.replyTo,
        to: summary.to,
        cc: summary.cc,
        bcc: summary.bcc,
        date: summary.date ?? input.receivedAt ?? at,
        snippet: summary.snippet,
        size: input.raw.byteLength,
        seen: input.seen ?? false,
        flagged: input.flagged ?? false,
        answered: input.answered ?? false,
        draft: input.draft ?? false,
        attachments: summary.attachments,
        authentication: summary.authentication,
        sentBy: input.sentBy ?? null,
        scheduledAt: null,
        scheduledBy: null,
        unsubscribe: summary.unsubscribe,
        replyToMessage: input.replyToMessage ?? null,
        forwardOf: input.forwardOf ?? null,
        trashedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      const previous = input.id ? find(input.id) : undefined;
      database.transaction(() => {
        if (previous) {
          database.delete(messages).where(eq(messages.id, id)).run();
          changeUsage(previous.mailboxId, -previous.size);
        }
        database.insert(messages).values(row).run();
        changeUsage(row.mailboxId, row.size);
        index(row, summary.text);
      });
      return row;
    },

    find,

    raw: (id: string) => store.read(id),

    list(query: MessageQuery): MessageRow[] {
      if (query.mailboxIds.length === 0) return [];
      const conditions: (SQL | undefined)[] = [inArray(messages.mailboxId, [...query.mailboxIds])];
      const search = query.search;
      const folder = query.folder ?? search?.folder ?? undefined;
      if (query.thread) {
        conditions.push(eq(messages.threadId, query.thread));
        const aside = setAsideIds(query.mailboxIds);
        if (aside.length > 0) conditions.push(notInArray(messages.folderId, aside));
      } else if (folder) {
        conditions.push(inArray(messages.folderId, folderIds(query.mailboxIds, folder)));
      } else {
        const aside = setAsideIds(query.mailboxIds);
        if (aside.length > 0) conditions.push(notInArray(messages.folderId, aside));
      }
      if (query.before) conditions.push(lt(messages.date, query.before));
      if (query.unread || search?.unread === true) conditions.push(eq(messages.seen, false));
      if (search?.unread === false) conditions.push(eq(messages.seen, true));
      if (query.flagged || search?.flagged) conditions.push(eq(messages.flagged, true));
      if (search?.hasAttachment) {
        conditions.push(
          sql`exists (select 1 from json_each(${messages.attachments}) where json_extract(value, '$.inline') = 0)`,
        );
      }
      if (search?.after)
        conditions.push(sql`${messages.date} >= ${new Date(search.after).getTime()}`);
      if (search?.before)
        conditions.push(sql`${messages.date} < ${new Date(search.before).getTime()}`);
      const match = search ? ftsQuery(search) : null;
      if (match) {
        conditions.push(
          sql`${messages.id} in (select message_id from message_search where message_search match ${match})`,
        );
      }
      if (search && search.excluded.length > 0) {
        conditions.push(
          sql`${messages.id} not in (select message_id from message_search where message_search match ${search.excluded.map(prefix).join(' OR ')})`,
        );
      }
      return database
        .select()
        .from(messages)
        .where(and(...conditions))
        .orderBy(desc(messages.date), desc(messages.id))
        .limit(query.limit)
        .all();
    },

    update(id: string, change: Partial<MessageRow>): MessageRow | undefined {
      database
        .update(messages)
        .set({ ...change, updatedAt: new Date() })
        .where(eq(messages.id, id))
        .run();
      return find(id);
    },

    /** Moves a message: into the trash or the spam it remembers where it was. */
    move(row: MessageRow, folder: FolderRow): MessageRow | undefined {
      const aside = folder.role === 'trash' || folder.role === 'spam';
      const wasAside = row.trashedAt !== null;
      return this.update(row.id, {
        folderId: folder.id,
        previousFolderId: aside ? (wasAside ? row.previousFolderId : row.folderId) : null,
        trashedAt: aside ? (wasAside ? row.trashedAt : new Date()) : null,
      });
    },

    /** Deletes messages for good: rows, words and bytes. */
    async delete(ids: readonly string[]): Promise<void> {
      if (ids.length === 0) return;
      const rows = database
        .select()
        .from(messages)
        .where(inArray(messages.id, [...ids]))
        .all();
      database.transaction(() => {
        for (const row of rows) {
          database.delete(messages).where(eq(messages.id, row.id)).run();
          database.run(sql`DELETE FROM message_search WHERE message_id = ${row.id}`);
          changeUsage(row.mailboxId, -row.size);
        }
      });
      await Promise.all(rows.map((row) => store.delete(row.id)));
    },

    inFolder(folderId: string): MessageRow[] {
      return database.select().from(messages).where(eq(messages.folderId, folderId)).all();
    },

    /** A mailbox's messages' ids, before the mailbox goes. */
    idsOfMailbox(mailboxId: string): string[] {
      return database
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.mailboxId, mailboxId))
        .all()
        .map(({ id }) => id);
    },

    unreadInInbox(mailboxId: string): number {
      const inbox = folderByRole(mailboxId, 'inbox');
      if (!inbox) return 0;
      const result = database
        .select({ count: sql<number>`count(*)` })
        .from(messages)
        .where(and(eq(messages.folderId, inbox.id), eq(messages.seen, false)))
        .get();
      return Number(result?.count ?? 0);
    },

    /** Drafts whose time to be sent has come. */
    scheduledDue(at: Date): MessageRow[] {
      return database
        .select()
        .from(messages)
        .where(
          and(isNotNull(messages.scheduledAt), sql`${messages.scheduledAt} <= ${at.getTime()}`),
        )
        .all();
    },

    /** Messages in the trash or the spam since before `at`. */
    trashedBefore(at: Date): string[] {
      return database
        .select({ id: messages.id })
        .from(messages)
        .where(and(isNotNull(messages.trashedAt), lt(messages.trashedAt, at)))
        .all()
        .map(({ id }) => id);
    },

    /** The message a mailbox has with this `Message-ID`, if any. */
    byMessageId(mailboxId: string, messageId: string): MessageRow | undefined {
      return database
        .select()
        .from(messages)
        .where(and(eq(messages.mailboxId, mailboxId), eq(messages.messageId, messageId)))
        .get();
    },

    /** Forgets what a mailbox held, once its rows went with it: its words and its bytes. */
    async forgetMailbox(mailboxId: string, ids: readonly string[]): Promise<void> {
      database.run(sql`DELETE FROM message_search WHERE mailbox_id = ${mailboxId}`);
      await Promise.all(ids.map((id) => store.delete(id)));
    },
  };
}

export type MessageRepository = ReturnType<typeof createMessageRepository>;
