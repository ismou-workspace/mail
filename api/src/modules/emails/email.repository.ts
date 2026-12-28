import { randomUUID } from 'node:crypto';
import {
  isFolderRole,
  type MailFolder,
  type MailFolderRole,
  type MailSearch,
} from '@ismou-workspace/mail-contracts';
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { MailDatabase } from '../../database/mail-database';
import { mailboxes } from '../mailboxes/mailbox.entity';
import { folderAt, folderPath, folderPathOf } from '../providers/folder-paths';
import type { EmailStore } from '../store/email-store';
import { emails, folders } from './email.entity';
import { type EmailSummary, unsubscribeOf } from './email-parsing';

export type FolderRow = typeof folders.$inferSelect;
export type EmailRow = typeof emails.$inferSelect;
/** A row with what is found beside it: whether it waits for an answer, when its list was left. */
export type EmailDetail = EmailRow & { needsReply: boolean; unsubscribedAt: Date | null };

/*
 * Written with their tables' names: drizzle leaves them out of a selection, and these look at
 * other rows of the same names.
 */
const NEEDS_REPLY = sql`
  emails.expects_reply = 1 and emails.answered = 0 and emails.draft = 0
  and exists (
    select 1 from folders f
    where f.id = emails.folder_id and (f.role is null or f.role = 'inbox'))
  and not exists (
    select 1 from emails later join mailboxes m on m.id = later.mailbox_id
    where later.mailbox_id = emails.mailbox_id and later.thread_id = emails.thread_id
      and later.date >= emails.date and later.draft = 0
      and (lower(json_extract(later."from", '$.address')) = m.address
        or exists (
          select 1 from json_each(m.aliases) a
          where a.value = lower(json_extract(later."from", '$.address')))))`;

const UNSUBSCRIBED_AT = sql`(
  select u.at from unsubscriptions u
  where u.mailbox_id = emails.mailbox_id
    and u.sender = lower(json_extract(emails."from", '$.address')))`;

const DETAIL = {
  ...getTableColumns(emails),
  needsReply: sql<boolean>`(${NEEDS_REPLY})`.mapWith(Boolean),
  unsubscribedAt: sql<Date | null>`${UNSUBSCRIBED_AT}`.mapWith((at: number) => new Date(at)),
};

/** The folders a hosted mailbox starts with, in the order shown. */
export const DEFAULT_FOLDERS: readonly { role: MailFolderRole; name: string }[] = [
  { role: 'inbox', name: 'Inbox' },
  { role: 'drafts', name: 'Drafts' },
  { role: 'sent', name: 'Sent' },
  { role: 'archive', name: 'Archive' },
  { role: 'spam', name: 'Spam' },
  { role: 'trash', name: 'Trash' },
];

/** Where emails leave lists by default: they show only when asked for. */
const SET_ASIDE_ROLES: readonly MailFolderRole[] = ['trash', 'spam'];

export interface StoredEmailInput {
  mailboxId: string;
  folderId: string;
  raw: Uint8Array;
  summary: EmailSummary;
  seen?: boolean;
  flagged?: boolean;
  answered?: boolean;
  draft?: boolean;
  sentBy?: string | null;
  /** The server saw who sent it, or sent it itself (`provesSender`). */
  senderVerified?: boolean;
  /** When it was received: its date when its own is missing. */
  receivedAt?: Date;
  /** A draft's links. */
  replyToEmail?: string | null;
  forwardOf?: string | null;
  /** Someone asks something of the mailbox's owner. */
  expectsReply?: boolean;
  /** Kept instead of a new id (a draft saved again keeps its id). */
  id?: string;
}

export interface EmailQuery {
  mailboxIds: readonly string[];
  /** A folder id, a role, or `name:<path>`. */
  folder?: string;
  search?: MailSearch;
  thread?: string;
  before?: Date;
  limit: number;
  unread?: boolean;
  flagged?: boolean;
  /** Holding a file that isn't inline. */
  attachments?: boolean;
  needsReply?: boolean;
  /** From, to or cc any of these addresses (lower case). */
  with?: readonly string[];
  /** Held and scheduled emails, the soonest first: `folder` and `before` are ignored. */
  sending?: boolean;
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

/** A search's folder: a role, or else a folder's path. */
const searchedFolderOf = (folder: string | undefined) =>
  folder === undefined || isFolderRole(folder) ? folder : `name:${folder}`;

/** From, to or cc any of these (lower case) addresses. */
function withAny(addresses: readonly string[]): SQL {
  const wanted = sql.join(
    addresses.map((address) => sql`${address}`),
    sql`, `,
  );
  const listed = (column: typeof emails.to | typeof emails.cc) =>
    sql`exists (select 1 from json_each(${column}) where lower(json_extract(value, '$.address')) in (${wanted}))`;
  return sql`(lower(json_extract(${emails.from}, '$.address')) in (${wanted}) or ${listed(emails.to)} or ${listed(emails.cc)})`;
}

const unsubscribeColumns = (summary: EmailSummary) => {
  const found = unsubscribeOf(
    summary.listUnsubscribe,
    summary.listUnsubscribePost,
    summary.authentication,
  );
  return { unsubscribe: found?.url ?? null, unsubscribeKind: found?.kind ?? null };
};

/**
 * The folders and emails the app keeps (hosted mailboxes, and linked ones' drafts): rows
 * for lists and search, bytes in the store. An email's id names its bytes.
 */
export function createEmailRepository(database: MailDatabase, store: EmailStore) {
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

  const folderByPath = (mailboxId: string, path: string) => folderAt(folderRows(mailboxId), path);

  /** A folder of these mailboxes, by id, role or `name:<path>`: the ids it names. */
  function folderIds(mailboxIds: readonly string[], folder: string): string[] {
    const path = folderPathOf(folder);
    if (path !== undefined) {
      return mailboxIds.flatMap((id) => folderByPath(id, path)?.id ?? []);
    }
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

  /** Outside the trash and the spam. */
  function notAside(mailboxIds: readonly string[]): SQL | undefined {
    const aside = setAsideIds(mailboxIds);
    return aside.length > 0 ? notInArray(emails.folderId, aside) : undefined;
  }

  function changeUsage(mailboxId: string, bytes: number) {
    database
      .update(mailboxes)
      .set({ usedBytes: sql`max(0, ${mailboxes.usedBytes} + ${bytes})` })
      .where(eq(mailboxes.id, mailboxId))
      .run();
  }

  /** The conversation an email belongs to: that of an email it answers or refers to. */
  function threadOf(mailboxId: string, summary: EmailSummary): string {
    const related = [summary.inReplyTo, ...summary.references].filter(
      (id): id is string => id !== null,
    );
    if (related.length > 0) {
      const found = database
        .select({ threadId: emails.threadId })
        .from(emails)
        .where(and(eq(emails.mailboxId, mailboxId), inArray(emails.messageId, related)))
        .get();
      if (found) return found.threadId;
    }
    // An email others already answered (they came first): their conversation.
    if (summary.messageId) {
      const answer = database
        .select({ threadId: emails.threadId })
        .from(emails)
        .where(and(eq(emails.mailboxId, mailboxId), eq(emails.inReplyTo, summary.messageId)))
        .get();
      if (answer) return answer.threadId;
    }
    return randomUUID();
  }

  function index(row: EmailRow, text: string) {
    database.run(sql`DELETE FROM email_search WHERE email_id = ${row.id}`);
    database.run(sql`INSERT INTO email_search (email_id, mailbox_id, subject, sender, recipients, body)
      VALUES (${row.id}, ${row.mailboxId}, ${row.subject}, ${addressText([row.from, row.sender])},
        ${addressText([...row.to, ...row.cc, ...row.bcc])}, ${text})`);
  }

  function find(id: string): EmailDetail | undefined {
    return database.select(DETAIL).from(emails).where(eq(emails.id, id)).get();
  }

  return {
    folderRows,
    folderByRole,
    folderByPath,
    findFolder(id: string): FolderRow | undefined {
      return database.select().from(folders).where(eq(folders.id, id)).get();
    },

    /** The mailbox's folders with their counts, its default ones first. */
    folders(mailboxId: string): MailFolder[] {
      const counts = new Map(
        database
          .select({
            folderId: emails.folderId,
            total: sql<number>`count(*)`,
            unread: sql<number>`sum(case when ${emails.seen} then 0 else 1 end)`,
          })
          .from(emails)
          .where(eq(emails.mailboxId, mailboxId))
          .groupBy(emails.folderId)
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

    /**
     * Deletes a folder (and those within it): their emails go to `trashId`. What it held, the
     * parents first: what bringing it back needs.
     */
    deleteFolder(id: string, trashId: string): { path: string; emails: string[] }[] {
      const row = database.select().from(folders).where(eq(folders.id, id)).get();
      if (!row) return [];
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
      const held = all
        .filter((folder) => doomed.has(folder.id))
        .map((folder) => ({
          path: folderPath(folder, all),
          emails: database
            .select({ id: emails.id })
            .from(emails)
            .where(eq(emails.folderId, folder.id))
            .all()
            .map((email) => email.id),
        }))
        .sort((left, right) => left.path.localeCompare(right.path));
      const at = new Date();
      database
        .update(emails)
        .set({ folderId: trashId, previousFolderId: null, trashedAt: at, updatedAt: at })
        .where(inArray(emails.folderId, [...doomed]))
        .run();
      database
        .delete(folders)
        .where(inArray(folders.id, [...doomed]))
        .run();
      return held;
    },

    /** Stores an email: its bytes, its row, its words. */
    async insert(input: StoredEmailInput): Promise<EmailDetail> {
      const id = input.id ?? randomUUID();
      await store.write(id, input.raw);
      const at = new Date();
      const { summary } = input;
      // Written over, it stays in its conversation even if the rest of it is gone.
      const previous = input.id ? find(input.id) : undefined;
      const row: EmailRow = {
        id,
        mailboxId: input.mailboxId,
        folderId: input.folderId,
        previousFolderId: null,
        threadId: previous?.threadId ?? threadOf(input.mailboxId, summary),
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
        senderVerified: input.senderVerified ?? false,
        scheduledAt: null,
        scheduledBy: null,
        held: false,
        sendError: null,
        delivery: null,
        expectsReply: input.expectsReply ?? false,
        ...unsubscribeColumns(summary),
        replyToEmail: input.replyToEmail ?? null,
        forwardOf: input.forwardOf ?? null,
        trashedAt: null,
        createdAt: at,
        updatedAt: at,
      };
      database.transaction(() => {
        if (previous) {
          database.delete(emails).where(eq(emails.id, id)).run();
          changeUsage(previous.mailboxId, -previous.size);
        }
        database.insert(emails).values(row).run();
        changeUsage(row.mailboxId, row.size);
        index(row, summary.text);
      });
      return find(id) as EmailDetail;
    },

    find,

    raw: (id: string) => store.read(id),

    list(query: EmailQuery): EmailDetail[] {
      if (query.mailboxIds.length === 0) return [];
      const conditions: (SQL | undefined)[] = [inArray(emails.mailboxId, [...query.mailboxIds])];
      const search = query.search;
      const searched = search?.folder;
      // `in:anywhere` looks in the trash and the spam too.
      const folder =
        query.folder ?? (searched === 'anywhere' ? undefined : searchedFolderOf(searched));
      if (query.sending) {
        conditions.push(isNotNull(emails.scheduledAt));
      } else if (query.thread) {
        conditions.push(eq(emails.threadId, query.thread));
        conditions.push(notAside(query.mailboxIds));
      } else if (folder) {
        conditions.push(inArray(emails.folderId, folderIds(query.mailboxIds, folder)));
        // An email on its way is a draft no one can take for one to finish.
        conditions.push(isNull(emails.scheduledAt));
      } else if (searched !== 'anywhere') {
        conditions.push(notAside(query.mailboxIds));
      }
      if (query.before && !query.sending) conditions.push(lt(emails.date, query.before));
      if (query.unread || search?.unread === true) conditions.push(eq(emails.seen, false));
      if (search?.unread === false) conditions.push(eq(emails.seen, true));
      if (query.flagged || search?.flagged) conditions.push(eq(emails.flagged, true));
      if (query.attachments || search?.hasAttachment) {
        conditions.push(
          sql`exists (select 1 from json_each(${emails.attachments}) where json_extract(value, '$.inline') = 0)`,
        );
      }
      if (query.needsReply) conditions.push(sql`(${NEEDS_REPLY})`);
      if (query.with) conditions.push(withAny(query.with));
      if (search?.after)
        conditions.push(sql`${emails.date} >= ${new Date(search.after).getTime()}`);
      if (search?.before)
        conditions.push(sql`${emails.date} < ${new Date(search.before).getTime()}`);
      const match = search ? ftsQuery(search) : null;
      if (match) {
        conditions.push(
          sql`${emails.id} in (select email_id from email_search where email_search match ${match})`,
        );
      }
      if (search && search.excluded.length > 0) {
        conditions.push(
          sql`${emails.id} not in (select email_id from email_search where email_search match ${search.excluded.map(prefix).join(' OR ')})`,
        );
      }
      return database
        .select(DETAIL)
        .from(emails)
        .where(and(...conditions))
        .orderBy(
          ...(query.sending
            ? [asc(emails.scheduledAt), asc(emails.id)]
            : [desc(emails.date), desc(emails.id)]),
        )
        .limit(query.limit)
        .all();
    },

    update(id: string, change: Partial<EmailRow>): EmailDetail | undefined {
      database
        .update(emails)
        .set({ ...change, updatedAt: new Date() })
        .where(eq(emails.id, id))
        .run();
      return find(id);
    },

    /** Moves an email: into the trash or the spam it remembers where it was. */
    move(row: EmailRow, folder: FolderRow): EmailDetail | undefined {
      const aside = folder.role === 'trash' || folder.role === 'spam';
      const wasAside = row.trashedAt !== null;
      return this.update(row.id, {
        folderId: folder.id,
        previousFolderId: aside ? (wasAside ? row.previousFolderId : row.folderId) : null,
        trashedAt: aside ? (wasAside ? row.trashedAt : new Date()) : null,
        // What is thrown away doesn't leave.
        ...(aside ? { scheduledAt: null, scheduledBy: null, held: false } : {}),
      });
    },

    /** Deletes emails for good: rows, words and bytes. The mailboxes they were in. */
    async delete(ids: readonly string[]): Promise<string[]> {
      if (ids.length === 0) return [];
      const rows = database
        .select()
        .from(emails)
        .where(inArray(emails.id, [...ids]))
        .all();
      database.transaction(() => {
        for (const row of rows) {
          database.delete(emails).where(eq(emails.id, row.id)).run();
          database.run(sql`DELETE FROM email_search WHERE email_id = ${row.id}`);
          changeUsage(row.mailboxId, -row.size);
        }
      });
      await Promise.all(rows.map((row) => store.delete(row.id)));
      return [...new Set(rows.map((row) => row.mailboxId))];
    },

    inFolder(folderId: string): EmailRow[] {
      return database.select().from(emails).where(eq(emails.folderId, folderId)).all();
    },

    /** A mailbox's emails' ids, before the mailbox goes. */
    idsOfMailbox(mailboxId: string): string[] {
      return database
        .select({ id: emails.id })
        .from(emails)
        .where(eq(emails.mailboxId, mailboxId))
        .all()
        .map(({ id }) => id);
    },

    /** The bytes these mailboxes' emails take here, and of those the ones in the trash. */
    sizes(mailboxIds: readonly string[]): { bytes: number; trashBytes: number } {
      const found = database
        .select({
          bytes: sql<number>`coalesce(sum(${emails.size}), 0)`,
          trashBytes: sql<number>`coalesce(sum(case when ${folders.role} = 'trash' then ${emails.size} else 0 end), 0)`,
        })
        .from(emails)
        .innerJoin(folders, eq(folders.id, emails.folderId))
        .where(inArray(emails.mailboxId, [...mailboxIds]))
        .get();
      return { bytes: Number(found?.bytes ?? 0), trashBytes: Number(found?.trashBytes ?? 0) };
    },

    unreadInInbox(mailboxId: string): number {
      const inbox = folderByRole(mailboxId, 'inbox');
      if (!inbox) return 0;
      const result = database
        .select({ count: sql<number>`count(*)` })
        .from(emails)
        .where(and(eq(emails.folderId, inbox.id), eq(emails.seen, false)))
        .get();
      return Number(result?.count ?? 0);
    },

    /** Drafts whose time to be sent has come. */
    scheduledDue(at: Date): EmailRow[] {
      return database
        .select()
        .from(emails)
        .where(and(isNotNull(emails.scheduledAt), sql`${emails.scheduledAt} <= ${at.getTime()}`))
        .all();
    },

    /** When the next waiting email leaves, `except` those aside. */
    nextScheduledAt(except: readonly string[]): Date | null {
      const next = database
        .select({ at: emails.scheduledAt })
        .from(emails)
        .where(
          and(
            isNotNull(emails.scheduledAt),
            except.length > 0 ? notInArray(emails.id, [...except]) : undefined,
          ),
        )
        .orderBy(asc(emails.scheduledAt))
        .limit(1)
        .get();
      return next?.at ?? null;
    },

    /** Emails in the trash or the spam since before `at`, with whose they are. */
    trashedBefore(
      at: Date,
    ): { id: string; ownerId: string; role: MailFolderRole | null; trashedAt: Date | null }[] {
      return database
        .select({
          id: emails.id,
          ownerId: mailboxes.ownerId,
          role: folders.role,
          trashedAt: emails.trashedAt,
        })
        .from(emails)
        .innerJoin(folders, eq(folders.id, emails.folderId))
        .innerJoin(mailboxes, eq(mailboxes.id, emails.mailboxId))
        .where(and(isNotNull(emails.trashedAt), lt(emails.trashedAt, at)))
        .all();
    },

    /** The email a mailbox has with this `Message-ID`, if any. */
    byMessageId(mailboxId: string, messageId: string): EmailRow | undefined {
      return database
        .select()
        .from(emails)
        .where(and(eq(emails.mailboxId, mailboxId), eq(emails.messageId, messageId)))
        .get();
    },

    /** Forgets what a mailbox held, once its rows went with it: its words and its bytes. */
    async forgetMailbox(mailboxId: string, ids: readonly string[]): Promise<void> {
      database.run(sql`DELETE FROM email_search WHERE mailbox_id = ${mailboxId}`);
      await Promise.all(ids.map((id) => store.delete(id)));
    },
  };
}

export type EmailRepository = ReturnType<typeof createEmailRepository>;
