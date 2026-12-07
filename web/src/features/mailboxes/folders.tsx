import type { MailFolder, MailFolderRole } from '@ismou-workspace/mail-contracts';
import {
  ArchiveIcon,
  FolderSimpleIcon,
  NotePencilIcon,
  PaperPlaneTiltIcon,
  TrashIcon,
  TrayIcon,
  WarningOctagonIcon,
} from '@phosphor-icons/react';
import type * as React from 'react';
import { useMessages } from '../../translations';

/** The folders playing a role, in the order every mail client shows them. */
export const ROLE_ORDER: readonly MailFolderRole[] = [
  'inbox',
  'drafts',
  'sent',
  'archive',
  'spam',
  'trash',
];

export const ROLE_ICONS: Record<MailFolderRole, React.ReactNode> = {
  inbox: <TrayIcon />,
  drafts: <NotePencilIcon />,
  sent: <PaperPlaneTiltIcon />,
  archive: <ArchiveIcon />,
  spam: <WarningOctagonIcon />,
  trash: <TrashIcon />,
};

export function folderIcon(folder: Pick<MailFolder, 'role'>): React.ReactNode {
  return folder.role ? ROLE_ICONS[folder.role] : <FolderSimpleIcon />;
}

/** The roles first, in their order, then the others by name. */
export function sortFolders(folders: readonly MailFolder[]): MailFolder[] {
  const rank = (folder: MailFolder) =>
    folder.role ? ROLE_ORDER.indexOf(folder.role) : ROLE_ORDER.length;
  return [...folders].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** A folder's name: a role's in the language spoken, another's as its provider names it. */
export function useFolderName() {
  const t = useMessages().folders;
  return (folder: Pick<MailFolder, 'role' | 'name'> | undefined, fallback?: string) =>
    folder?.role ? t[folder.role] : (folder?.name ?? fallback ?? '');
}

/** The count a folder shows: what waits in the inbox and others, what a drafts folder holds. */
export function folderCount(folder: MailFolder): number | undefined {
  const count = folder.role === 'drafts' ? folder.total : folder.unread;
  if (folder.role === 'sent' || folder.role === 'trash' || folder.role === 'archive') {
    return undefined;
  }
  return count ? count : undefined;
}
