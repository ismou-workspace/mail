import { isFolderRole, type MailFolder, type Message } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type { MailBackend, MessageView } from '../providers/mail-backend';
import type { FolderRow, MessageRepository, MessageRow } from './message.repository';

export function messageOfRow(row: MessageRow): Message {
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
    seen: row.seen,
    flagged: row.flagged,
    answered: row.answered,
    draft: row.draft,
    attachments: row.attachments,
    authentication: row.authentication,
    sentBy: row.sentBy,
    scheduledAt: row.scheduledAt?.toISOString() ?? null,
    unsubscribe: row.unsubscribe,
  };
}

export const viewOfRow = (row: MessageRow): MessageView => ({
  id: row.id,
  mailboxId: row.mailboxId,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  data: messageOfRow(row),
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
 * A mailbox whose folders and messages the app keeps (a hosted one): every change is the
 * store's. `onlyDrafts`: a linked mailbox's drafts, its one local folder.
 */
export function createLocalBackend(
  mailboxId: string,
  repository: MessageRepository,
): MailBackend & {
  folderOf(folder: string): FolderRow | undefined;
  rowOf(id: string): MessageRow | undefined;
} {
  function folderOf(folder: string): FolderRow | undefined {
    if (isFolderRole(folder)) return repository.folderByRole(mailboxId, folder);
    const row = repository.findFolder(folder);
    return row?.mailboxId === mailboxId ? row : undefined;
  }

  function requireFolder(folder: string): FolderRow {
    const row = folderOf(folder);
    if (!row) throw new HTTPException(400, { message: 'No such folder in this mailbox.' });
    return row;
  }

  function rowOf(id: string): MessageRow | undefined {
    const row = repository.find(id);
    return row?.mailboxId === mailboxId ? row : undefined;
  }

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
      repository.deleteFolder(row.id, trash.id);
    },

    async emptyFolder(id) {
      const row = requireFolder(id);
      if (row.role !== 'trash' && row.role !== 'spam') {
        throw new HTTPException(400, { message: 'Only the trash and the spam can be emptied.' });
      }
      await repository.delete(repository.inFolder(row.id).map(({ id: messageId }) => messageId));
    },

    async list(query) {
      if (query.folder && !folderOf(query.folder)) return [];
      return repository.list({ ...query, mailboxIds: [mailboxId] }).map(viewOfRow);
    },

    async read(id) {
      const row = rowOf(id);
      return row ? viewOfRow(row) : undefined;
    },

    async raw(id) {
      return rowOf(id) ? repository.raw(id) : undefined;
    },

    async update(id, change) {
      let row = rowOf(id);
      if (!row) return undefined;
      if (change.folder !== undefined) {
        const folder = requireFolder(change.folder);
        if (row.draft && folder.role !== 'drafts' && folder.role !== 'trash') {
          throw new HTTPException(400, { message: 'A draft stays in the drafts or the trash.' });
        }
        row = repository.move(row, folder) ?? row;
      }
      const flags = {
        ...(change.seen !== undefined ? { seen: change.seen } : {}),
        ...(change.flagged !== undefined ? { flagged: change.flagged } : {}),
        ...(change.answered !== undefined ? { answered: change.answered } : {}),
      };
      if (Object.keys(flags).length > 0) row = repository.update(row.id, flags) ?? row;
      return viewOfRow(row);
    },

    async trash(id) {
      const row = rowOf(id);
      if (!row) throw new HTTPException(404, { message: 'No such message.' });
      const trash = repository.folderByRole(mailboxId, 'trash');
      const folder = repository.findFolder(row.folderId);
      if (!trash || folder?.role === 'trash') {
        await repository.delete([row.id]);
        return;
      }
      repository.move(row, trash);
    },

    async deleteForever(id) {
      if (!rowOf(id)) throw new HTTPException(404, { message: 'No such message.' });
      await repository.delete([id]);
    },

    async unread() {
      return repository.unreadInInbox(mailboxId);
    },
  };
}
