import type {
  Email,
  MailFolder,
  MailFolderChange,
  MailFolderDeletion,
  MailSearch,
} from '@ismou-workspace/mail-contracts';

/** An email as the providers serve it: the entity's frame and its data. */
export interface EmailView {
  id: string;
  mailboxId: string;
  createdAt: Date;
  updatedAt: Date;
  data: Email;
}

export interface ListQuery {
  /** A folder id, a role, or `name:<path>`. */
  folder?: string;
  search?: MailSearch;
  thread?: string;
  before?: Date;
  limit: number;
  unread?: boolean;
  flagged?: boolean;
  attachments?: boolean;
  needsReply?: boolean;
  /** From, to or cc any of these addresses (lower case). */
  with?: readonly string[];
  /** Held and scheduled emails only, the soonest first. */
  sending?: boolean;
}

/** An email as far as exporting and emptying need it. */
export interface EmailEntry {
  id: string;
  date: Date;
  subject: string;
  size: number;
}

export interface EmailChange {
  seen?: boolean;
  flagged?: boolean;
  answered?: boolean;
}

/** An email that changed folder: its id there; `null` when its server doesn't say. */
export interface Moved {
  id: string | null;
}

/**
 * Where one mailbox's folders and emails live: the app's own store (hosted mailboxes), or an
 * IMAP server (linked ones, whose drafts the app keeps). Ids are the backend's: an email moved
 * on an IMAP server gets a new one.
 */
export interface MailBackend {
  folders(): Promise<MailFolder[]>;
  createFolder(name: string, parentId: string | null): Promise<MailFolder>;
  updateFolder(change: MailFolderChange & { id: string }): Promise<MailFolder>;
  /** The folder and those within it go, their emails to the trash. */
  deleteFolder(id: string): Promise<MailFolderDeletion>;
  /** Deletes for good what the trash or the spam holds. */
  emptyFolder(id: string): Promise<void>;
  list(query: ListQuery): Promise<EmailView[]>;
  /** Everything a folder holds (an id, a role or `name:<path>`). */
  entries(folder: string): Promise<EmailEntry[]>;
  read(id: string): Promise<EmailView | undefined>;
  raw(id: string): Promise<Buffer | undefined>;
  update(id: string, change: EmailChange): Promise<EmailView | undefined>;
  /*
   * Moves answer `null` when nothing changed: the email lies there already. A folder is an id,
   * a role or `name:<path>`, made when the mailbox has none.
   */
  move(id: string, folder: string): Promise<Moved | null>;
  trash(id: string): Promise<Moved | null>;
  /** Out of the trash or the spam: to `folder`, else where it was, else the inbox. */
  restore(id: string, folder?: string): Promise<Moved | null>;
  /** Marks everything unread in a folder as read: the ids that were. */
  markRead(folder: string): Promise<string[]>;
  deleteForever(id: string): Promise<void>;
  /** Unread emails in its inbox, when known cheaply. */
  unread(): Promise<number | null>;
}
