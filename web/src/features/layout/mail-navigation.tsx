import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS, type MailFolder } from '@ismou-workspace/mail-contracts';
import {
  Button,
  EntityMenu,
  type EntityMenuAction,
  EntityMenuButton,
  SidebarNav,
  SidebarNavItem,
  SidebarNavNote,
  SidebarNavSection,
} from '@ismou-workspace/ui';
import {
  EnvelopeSimpleIcon,
  GearSixIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  TrayIcon,
  UsersIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useMatch } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { DeleteFolderDialog, FolderDialog } from '../mailboxes/folder-dialogs';
import { folderCount, folderIcon, sortFolders, useFolderName } from '../mailboxes/folders';
import {
  type MailboxEntity,
  sortMailboxes,
  useFolders,
  useMailboxAbility,
  useMailboxes,
} from '../mailboxes/use-mailboxes';
import { useMailLocation } from '../messages/use-mail-location';

type FolderAction = { kind: 'create' } | { kind: 'rename' | 'delete'; folder: MailFolder };

interface MailboxNodeProps {
  mailbox: MailboxEntity;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  manage: boolean;
}

/** A mailbox, its unread count, and once expanded its folders. */
function MailboxNode({ mailbox, expanded, onExpandedChange, manage }: MailboxNodeProps) {
  const t = useMessages();
  const { account } = useAppSession();
  const location = useMailLocation();
  const folders = useFolders(expanded ? mailbox : undefined);
  const folderName = useFolderName();
  const [action, setAction] = useState<FolderAction>();
  const key = entityKey(mailbox);
  const current = !location.search && location.mailboxKey === key;
  const shared = mailbox.ownerId !== account.id;
  const unread = mailbox.data.unread ?? undefined;
  const canManage = manage && mailbox.data.capabilities.manageFolders;

  const folderActions = (folder: MailFolder): EntityMenuAction[] => [
    {
      id: 'rename',
      label: t.folders.rename,
      icon: <PencilSimpleIcon />,
      onSelect: () => setAction({ kind: 'rename', folder }),
    },
    {
      id: 'delete',
      label: t.folders.delete,
      icon: <TrashIcon />,
      destructive: true,
      onSelect: () => setAction({ kind: 'delete', folder }),
    },
  ];

  return (
    <>
      <SidebarNavItem
        asChild
        icon={shared ? <UsersIcon /> : <EnvelopeSimpleIcon />}
        active={current && location.folder === 'inbox' && !expanded}
        badge={unread || undefined}
        badgeLabel={unread ? t.navigation.unread(unread) : undefined}
        expanded={expanded}
        onExpandedChange={onExpandedChange}
        expandLabel={
          expanded
            ? t.navigation.hideFolders(mailbox.data.address)
            : t.navigation.showFolders(mailbox.data.address)
        }
        action={
          canManage && expanded ? (
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground"
              aria-label={t.folders.create}
              title={t.folders.create}
              onClick={() => setAction({ kind: 'create' })}
            >
              <PlusIcon />
            </Button>
          ) : undefined
        }
      >
        <Link to={location.folderTo(mailbox)} title={mailbox.data.address}>
          <span className="truncate">{mailbox.data.name || mailbox.data.address}</span>
        </Link>
      </SidebarNavItem>
      {expanded && mailbox.data.status.state === 'error' && (
        <SidebarNavNote icon={<WarningCircleIcon />}>
          {mailbox.data.status.message ?? t.navigation.unreachable}
        </SidebarNavNote>
      )}
      {expanded &&
        sortFolders(folders.data ?? []).map((folder) => {
          const count = folderCount(folder);
          const item = (
            <SidebarNavItem
              key={folder.id}
              asChild
              level={1}
              icon={folderIcon(folder)}
              active={current && (location.folder === folder.id || location.folder === folder.role)}
              badge={count}
              badgeLabel={count === undefined ? undefined : t.navigation.count(count)}
              action={canManage && !folder.role ? <EntityMenuButton size="icon-xs" /> : undefined}
            >
              <Link to={location.folderTo(mailbox, folder.role ?? folder.id)} title={folder.name}>
                <span className="truncate">{folderName(folder)}</span>
              </Link>
            </SidebarNavItem>
          );
          return canManage && !folder.role ? (
            <EntityMenu
              key={folder.id}
              label={t.folders.actionsFor(folder.name)}
              actions={folderActions(folder)}
            >
              {item}
            </EntityMenu>
          ) : (
            item
          );
        })}
      {action?.kind === 'create' && (
        <FolderDialog
          mailbox={mailbox}
          open
          onOpenChange={(open) => !open && setAction(undefined)}
        />
      )}
      {action?.kind === 'rename' && (
        <FolderDialog
          mailbox={mailbox}
          folder={action.folder}
          open
          onOpenChange={(open) => !open && setAction(undefined)}
        />
      )}
      {action?.kind === 'delete' && (
        <DeleteFolderDialog
          mailbox={mailbox}
          folder={action.folder}
          open
          onOpenChange={(open) => !open && setAction(undefined)}
        />
      )}
    </>
  );
}

/**
 * The sidebar: every inbox at once, then each mailbox (its folders below it, once expanded), and
 * the settings.
 */
export function MailNavigation() {
  const t = useMessages();
  const { account } = useAppSession();
  const location = useMailLocation();
  const mailboxes = useMailboxes();
  const can = useMailboxAbility(mailboxes.data?.providers);
  const inSettings = useMatch({ path: MAIL_WEB_PATHS.settings, end: false }) !== null;
  const list = sortMailboxes(mailboxes.data?.entities ?? [], account.id);
  // Expanded by hand; otherwise the mailbox listed, or the only one.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const isExpanded = (mailbox: MailboxEntity) =>
    expanded[entityKey(mailbox)] ??
    (list.length === 1 || location.mailboxKey === entityKey(mailbox));
  const unread = list.reduce((total, mailbox) => total + (mailbox.data.unread ?? 0), 0);

  return (
    <SidebarNav label={t.navigation.label}>
      {list.length > 1 && (
        <SidebarNavSection>
          <SidebarNavItem
            asChild
            icon={<TrayIcon />}
            active={
              !inSettings && !location.search && !location.mailboxKey && location.folder === 'inbox'
            }
            badge={unread || undefined}
            badgeLabel={unread ? t.navigation.unread(unread) : undefined}
          >
            <Link to={location.folderTo(undefined)}>{t.navigation.allInboxes}</Link>
          </SidebarNavItem>
        </SidebarNavSection>
      )}
      <SidebarNavSection label={t.navigation.mailboxes}>
        {list.map((mailbox) => (
          <MailboxNode
            key={entityKey(mailbox)}
            mailbox={mailbox}
            expanded={isExpanded(mailbox)}
            onExpandedChange={(next) =>
              setExpanded((current) => ({ ...current, [entityKey(mailbox)]: next }))
            }
            manage={can(mailbox, MAILBOX_OPERATIONS.createFolder)}
          />
        ))}
        {mailboxes.isSuccess && list.length === 0 && (
          <SidebarNavNote>{t.navigation.noMailbox}</SidebarNavNote>
        )}
      </SidebarNavSection>
      <SidebarNavSection>
        <SidebarNavItem asChild icon={<GearSixIcon />} active={inSettings}>
          <Link to={MAIL_WEB_PATHS.settings}>{t.navigation.settings}</Link>
        </SidebarNavItem>
      </SidebarNavSection>
    </SidebarNav>
  );
}
