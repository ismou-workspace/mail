import type {
  MailFolder,
  MailFolderChange,
  MailSearch,
  Message,
} from '@ismou-workspace/mail-contracts';

/** A message as the providers serve it: the entity's frame and its data. */
export interface MessageView {
  id: string;
  mailboxId: string;
  createdAt: Date;
  updatedAt: Date;
  data: Message;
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

export interface MessageChange {
  seen?: boolean;
  flagged?: boolean;
  /** A folder id or a role: where it moves. */
  folder?: string;
  answered?: boolean;
}

/**
 * Where one mailbox's folders and messages live: the app's own store (hosted mailboxes), or an
 * IMAP server (linked ones, whose drafts the app keeps). Ids are the backend's: a message moved
 * on an IMAP server gets a new one.
 */
export interface MailBackend {
  folders(): Promise<MailFolder[]>;
  createFolder(name: string, parentId: string | null): Promise<MailFolder>;
  updateFolder(change: MailFolderChange & { id: string }): Promise<MailFolder>;
  deleteFolder(id: string): Promise<void>;
  /** Deletes for good what the trash or the spam holds. */
  emptyFolder(id: string): Promise<void>;
  list(query: ListQuery): Promise<MessageView[]>;
  read(id: string): Promise<MessageView | undefined>;
  raw(id: string): Promise<Buffer | undefined>;
  update(id: string, change: MessageChange): Promise<MessageView | undefined>;
  /** To the trash; deleted for good when it lies there already. */
  trash(id: string): Promise<void>;
  deleteForever(id: string): Promise<void>;
  /** Unread messages in its inbox, when known cheaply. */
  unread(): Promise<number | null>;
}
