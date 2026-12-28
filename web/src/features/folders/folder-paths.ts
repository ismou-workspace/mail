import type { MailFolder } from '@ismou-workspace/mail-contracts';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

/** A folder's whole path: `Work/Invoices`. */
export function folderPath(folder: MailFolder, all: readonly MailFolder[]): string {
  const names = [folder.name];
  const seen = new Set([folder.id]);
  let parent = all.find((one) => one.id === folder.parentId);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    names.unshift(parent.name);
    parent = all.find((one) => one.id === parent?.parentId);
  }
  return names.join('/');
}

/** A folder of the person's, as one row: the folders of that path in every mailbox. */
export interface CommonFolder {
  path: string;
  total: number;
  unread: number;
  in: { mailbox: MailboxEntity; folder: MailFolder }[];
}

/** Folders with the same path, whatever the case, are one. */
export function commonFolders(
  mailboxes: readonly { mailbox: MailboxEntity; folders: readonly MailFolder[] }[],
): CommonFolder[] {
  const found = new Map<string, CommonFolder>();
  for (const { mailbox, folders } of mailboxes) {
    for (const folder of folders) {
      if (folder.role !== null) continue;
      const path = folderPath(folder, folders);
      const key = path.toLowerCase();
      const common = found.get(key) ?? { path, total: 0, unread: 0, in: [] };
      common.total += folder.total ?? 0;
      common.unread += folder.unread ?? 0;
      common.in.push({ mailbox, folder });
      found.set(key, common);
    }
  }
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Whether a new name for a folder is one another folder beside it has. */
export function nameTaken(all: readonly CommonFolder[], name: string, path: string | null) {
  const parent = path === null ? '' : path.split('/').slice(0, -1).join('/');
  const wanted = [parent, name.trim()].filter(Boolean).join('/').toLowerCase();
  return all.some(
    (one) => one.path.toLowerCase() === wanted && one.path.toLowerCase() !== path?.toLowerCase(),
  );
}
