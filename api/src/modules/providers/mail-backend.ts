import type {
  Email,
  MailFolder,
  MailFolderChange,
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
  /** A folder id, or a role. */
  folder?: string;
  search?: MailSearch;
  thread?: string;
  before?: Date;
  limit: number;
  unread?: boolean;
  flagged?: boolean;
}

export interface EmailChange {
  seen?: boolean;
  flagged?: boolean;
  /** A folder id or a role: where it moves. */
  folder?: string;
  answered?: boolean;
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
  deleteFolder(id: string): Promise<void>;
  /** Deletes for good what the trash or the spam holds. */
  emptyFolder(id: string): Promise<void>;
  list(query: ListQuery): Promise<EmailView[]>;
  read(id: string): Promise<EmailView | undefined>;
  raw(id: string): Promise<Buffer | undefined>;
  update(id: string, change: EmailChange): Promise<EmailView | undefined>;
  /** To the trash; deleted for good when it lies there already. */
  trash(id: string): Promise<void>;
  deleteForever(id: string): Promise<void>;
  /** Unread emails in its inbox, when known cheaply. */
  unread(): Promise<number | null>;
}
