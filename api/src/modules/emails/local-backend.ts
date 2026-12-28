import { type Email, isFolderRole, type MailFolder } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import { folderPathOf } from '../providers/folder-paths';
import type { EmailView, MailBackend } from '../providers/mail-backend';
import type { EmailDetail, EmailRepository, FolderRow } from './email.repository';
import { isCalendarFile } from './email-parsing';

export function emailOfRow(row: EmailDetail): Email {
  return {
    mailboxId: row.mailboxId,
    folders: [row.folderId],
    threadId: row.threadId,
    messageId: row.messageId,
    inReplyTo: row.inReplyTo,
    references: row.references,
    subject: row.subject,
    from: row.from,
    sender: row.sender,
    replyTo: row.replyTo,
    to: row.to,
    cc: row.cc,
    bcc: row.bcc,
    date: row.date.toISOString(),
    snippet: row.snippet,
    size: row.size,
    unread: !row.seen,
    flagged: row.flagged,
    answered: row.answered,
    draft: row.draft,
    attachments: row.attachments,
    authentication: row.authentication,
    sentBy: row.sentBy,
    sending: row.scheduledAt
      ? { state: row.held ? 'held' : 'scheduled', at: row.scheduledAt.toISOString() }
      : null,
    delivery: row.delivery,
    needsReply: row.needsReply,
    invitation: row.attachments.some(isCalendarFile),
    sendError: row.sendError,
    unsubscribe:
      row.unsubscribe && row.unsubscribeKind
        ? { kind: row.unsubscribeKind, url: row.unsubscribe }
        : null,
    unsubscribedAt: row.unsubscribedAt?.toISOString() ?? null,
  };
}

export const viewOfRow = (row: EmailDetail): EmailView => ({
  id: row.id,
  mailboxId: row.mailboxId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  data: emailOfRow(row),
});

const folderOfRow = (row: FolderRow): MailFolder => ({
  id: row.id,
  name: row.name,
  role: row.role,
  parentId: row.parentId,
  unread: null,
  total: null,
});

/**
 * A mailbox whose folders and emails the app keeps (a hosted one): every change is the
 * store's. A linked mailbox's drafts, and those thrown away, are kept the same way.
 */
export function createLocalBackend(
  mailboxId: string,
  repository: EmailRepository,
): MailBackend & {
  folderOf(folder: string): FolderRow | undefined;
  rowOf(id: string): EmailDetail | undefined;
} {
  function folderOf(folder: string): FolderRow | undefined {
    const path = folderPathOf(folder);
    if (path !== undefined) return repository.folderByPath(mailboxId, path);
    if (isFolderRole(folder)) return repository.folderByRole(mailboxId, folder);
    const row = repository.findFolder(folder);
    return row?.mailboxId === mailboxId ? row : undefined;
  }

  function requireFolder(folder: string): FolderRow {
    const row = folderOf(folder);
    if (!row) throw new HTTPException(400, { message: 'No such folder in this mailbox.' });
    return row;
  }

  /** The folder an email goes to: a `name:<path>` is made when missing, parents first. */
  function destination(folder: string): FolderRow {
    const path = folderPathOf(folder);
    if (path === undefined) return requireFolder(folder);
    const names = path
      .split('/')
      .map((name) => name.trim())
      .filter(Boolean);
    if (names.length === 0) throw new HTTPException(400, { message: 'Which folder?' });
    let parent: FolderRow | undefined;
    for (const [index, name] of names.entries()) {
      const prefix = names.slice(0, index + 1).join('/');
      parent =
        repository.folderByPath(mailboxId, prefix) ??
        repository.createFolder(mailboxId, name, parent?.id ?? null);
    }
    return parent as FolderRow;
  }

  function rowOf(id: string): EmailDetail | undefined {
    const row = repository.find(id);
    return row?.mailboxId === mailboxId ? row : undefined;
  }

  function require(id: string): EmailDetail {
    const row = rowOf(id);
    if (!row) throw new HTTPException(404, { message: 'No such email.' });
    return row;
  }

  function moveTo(row: EmailDetail, folder: FolderRow) {
    if (row.folderId === folder.id) return null;
    repository.move(row, folder);
    return { id: row.id };
  }

  const roleOfRow = (row: EmailDetail) => repository.findFolder(row.folderId)?.role ?? null;

  function checkParent(parentId: string | null, movingId?: string) {
    if (parentId === null) return;
    let current = repository.findFolder(parentId);
    if (!current || current.mailboxId !== mailboxId) {
      throw new HTTPException(400, { message: 'No such parent folder in this mailbox.' });
    }
    while (current) {
      if (current.id === movingId) {
        throw new HTTPException(400, { message: 'A folder cannot go into itself.' });
      }
      current = current.parentId ? repository.findFolder(current.parentId) : undefined;
    }
  }

  return {
    folderOf,
    rowOf,

    async folders() {
      return repository.folders(mailboxId);
    },

    async createFolder(name, parentId) {
      checkParent(parentId);
      return folderOfRow(repository.createFolder(mailboxId, name, parentId));
    },

    async updateFolder({ id, name, parentId }) {
      const row = requireFolder(id);
      if (row.role && parentId !== undefined && parentId !== null) {
        throw new HTTPException(400, { message: 'This folder stays at the top.' });
      }
      if (parentId !== undefined) checkParent(parentId, id);
      repository.updateFolder(row.id, {
        ...(name !== undefined ? { name } : {}),
        ...(parentId !== undefined ? { parentId } : {}),
      });
      return folderOfRow(requireFolder(row.id));
    },

    async deleteFolder(id) {
      const row = requireFolder(id);
      if (row.role) throw new HTTPException(400, { message: 'This folder cannot be deleted.' });
      const trash = repository.folderByRole(mailboxId, 'trash');
      if (!trash) throw new HTTPException(409, { message: 'This mailbox has no trash.' });
      return { folders: repository.deleteFolder(row.id, trash.id) };
    },

    async emptyFolder(id) {
      const row = requireFolder(id);
      if (row.role !== 'trash' && row.role !== 'spam') {
        throw new HTTPException(400, { message: 'Only the trash and the spam can be emptied.' });
      }
      await repository.delete(repository.inFolder(row.id).map(({ id }) => id));
    },

    async list(query) {
      if (query.folder && !folderOf(query.folder)) return [];
      return repository.list({ ...query, mailboxIds: [mailboxId] }).map(viewOfRow);
    },

    async entries(folder) {
      const row = folderOf(folder);
      if (!row) return [];
      return repository
        .inFolder(row.id)
        .map(({ id, date, subject, size }) => ({ id, date, subject, size }));
    },

    async read(id) {
      const row = rowOf(id);
      return row ? viewOfRow(row) : undefined;
    },

    async raw(id) {
      return rowOf(id) ? repository.raw(id) : undefined;
    },

    async update(id, change) {
      const row = rowOf(id);
      if (!row) return undefined;
      return viewOfRow(repository.update(row.id, change) ?? row);
    },

    async move(id, folder) {
      return moveTo(require(id), destination(folder));
    },

    async trash(id) {
      const row = require(id);
      if (roleOfRow(row) === 'trash') return null;
      return moveTo(row, requireFolder('trash'));
    },

    async restore(id, folder) {
      const row = require(id);
      const current = roleOfRow(row);
      if (current !== 'trash' && current !== 'spam') return null;
      const previous = row.previousFolderId ? folderOf(row.previousFolderId) : undefined;
      const target = folder
        ? destination(folder)
        : (previous ?? requireFolder(row.draft ? 'drafts' : 'inbox'));
      if (row.draft !== (target.role === 'drafts')) {
        throw new HTTPException(400, { message: 'Only drafts lie in the drafts.' });
      }
      return moveTo(row, target);
    },

    async markRead(folder) {
      const row = folderOf(folder);
      if (!row) return [];
      const unread = repository.inFolder(row.id).filter((email) => !email.seen);
      for (const email of unread) repository.update(email.id, { seen: true });
      return unread.map((email) => email.id);
    },

    async deleteForever(id) {
      if (!rowOf(id)) throw new HTTPException(404, { message: 'No such email.' });
      await repository.delete([id]);
    },

    async unread() {
      return repository.unreadInInbox(mailboxId);
    },
  };
}
