import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS, type MailFolder } from '@ismou-workspace/mail-contracts';
import {
  Button,
  EntityMenu,
  EntityMenuButton,
  SidebarNav,
  SidebarNavItem,
  SidebarNavNote,
  SidebarNavSection,
  useDropTarget,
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
import { useMailSelection } from '../emails/mail-selection';
import { useEmailActions } from '../emails/use-email-actions';
import { useMailLocation } from '../emails/use-mail-location';
import { DeleteFolderDialog, FolderDialog } from '../mailboxes/folder-dialogs';
import { folderCount, folderIcon, sortFolders, useFolderName } from '../mailboxes/folders';
import {
  type MailboxEntity,
  sortMailboxes,
  useFolders,
  useMailboxAbility,
  useMailboxes,
} from '../mailboxes/use-mailboxes';

type FolderAction = { kind: 'create' } | { kind: 'rename' | 'delete'; folder: MailFolder };

type EmailActions = ReturnType<typeof useEmailActions>;

/**
 * Makes a sidebar entry take the emails dragged onto it into a folder of a mailbox: those of that
 * mailbox which may move there (`canMoveInto`); then nothing stays picked.
 */
function useFolderDrop(
  id: string,
  label: string,
  mailbox: MailboxEntity,
  folder: MailFolder | undefined,
  actions: EmailActions,
) {
  const selection = useMailSelection();
  return useDropTarget({
    id,
    label,
    accepts: (item) =>
      folder !== undefined && actions.canMoveInto(mailbox, folder, selection.emailsOf(item)),
    onDrop: (item) => {
      if (!folder) return;
      actions.moveInto(mailbox, folder, selection.emailsOf(item));
      selection.setPicked(new Set());
    },
  });
}

interface FolderNodeProps {
  mailbox: MailboxEntity;
  folder: MailFolder;
  manage: boolean;
  actions: EmailActions;
  onAction: (action: FolderAction) => void;
}

/** A folder of a mailbox, its count; the emails dragged onto it move there. */
function FolderNode({ mailbox, folder, manage, actions, onAction }: FolderNodeProps) {
  const t = useMessages();
  const location = useMailLocation();
  const folderName = useFolderName();
  const name = folderName(folder);
  const drop = useFolderDrop(
    `mail-folder:${entityKey(mailbox)}:${folder.id}`,
    name,
    mailbox,
    folder,
    actions,
  );
  const current = !location.search && location.mailboxKey === entityKey(mailbox);
  const count = folderCount(folder);
  const custom = manage && !folder.role;
  const item = (
    <SidebarNavItem
      ref={drop.ref}
      dropState={drop.state}
      asChild
      level={1}
      icon={folderIcon(folder)}
      active={current && (location.folder === folder.id || location.folder === folder.role)}
      badge={count}
      badgeLabel={count === undefined ? undefined : t.navigation.count(count)}
      action={custom ? <EntityMenuButton size="icon-xs" /> : undefined}
    >
      <Link to={location.folderTo(mailbox, folder.role ?? folder.id)} title={folder.name}>
        <span className="truncate">{name}</span>
      </Link>
    </SidebarNavItem>
  );
  if (!custom) return item;
  return (
    <EntityMenu
      label={t.folders.actionsFor(folder.name)}
      actions={[
        {
          id: 'rename',
          label: t.folders.rename,
          icon: <PencilSimpleIcon />,
          onSelect: () => onAction({ kind: 'rename', folder }),
        },
        {
          id: 'delete',
          label: t.folders.delete,
          icon: <TrashIcon />,
          destructive: true,
          onSelect: () => onAction({ kind: 'delete', folder }),
        },
      ]}
    >
      {item}
    </EntityMenu>
  );
}

interface MailboxNodeProps {
  mailbox: MailboxEntity;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  manage: boolean;
  actions: EmailActions;
}

/**
 * A mailbox, its unread count, and once expanded its folders. The emails dragged onto it go to
 * its inbox.
 */
function MailboxNode({ mailbox, expanded, onExpandedChange, manage, actions }: MailboxNodeProps) {
  const t = useMessages();
  const { account } = useAppSession();
  const location = useMailLocation();
  const folders = useFolders(expanded ? mailbox : undefined);
  const [action, setAction] = useState<FolderAction>();
  const key = entityKey(mailbox);
  const inbox = actions.folders.get(key)?.find((folder) => folder.role === 'inbox');
  const drop = useFolderDrop(`mail-mailbox:${key}`, mailbox.data.address, mailbox, inbox, actions);
  const current = !location.search && location.mailboxKey === key;
  const shared = mailbox.ownerId !== account.id;
  const unread = mailbox.data.unread ?? undefined;
  const canManage = manage && mailbox.data.capabilities.manageFolders;

  return (
    <>
      <SidebarNavItem
        ref={drop.ref}
        dropState={drop.state}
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
          <span className="truncate">{mailbox.data.address}</span>
        </Link>
      </SidebarNavItem>
      {expanded && mailbox.data.status.state === 'error' && (
        <SidebarNavNote icon={<WarningCircleIcon />}>
          {mailbox.data.status.message ?? t.navigation.unreachable}
        </SidebarNavNote>
      )}
      {expanded &&
        sortFolders(folders.data ?? []).map((folder) => (
          <FolderNode
            key={folder.id}
            mailbox={mailbox}
            folder={folder}
            manage={canManage}
            actions={actions}
            onAction={setAction}
          />
        ))}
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
  const actions = useEmailActions();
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
            actions={actions}
          />
        ))}
        {mailboxes.isSuccess && list.length === 0 && (
          <SidebarNavNote>{t.navigation.noMailbox}</SidebarNavNote>
        )}
      </SidebarNavSection>
    </SidebarNav>
  );
}

/** The settings, pinned at the bottom of the sidebar, above the account. */
export function MailSettingsNavigation() {
  const t = useMessages();
  const inSettings = useMatch({ path: MAIL_WEB_PATHS.settings, end: false }) !== null;
  return (
    <SidebarNav label={t.navigation.label}>
      <SidebarNavSection>
        <SidebarNavItem asChild icon={<GearSixIcon />} active={inSettings}>
          <Link to={MAIL_WEB_PATHS.settings}>{t.navigation.settings}</Link>
        </SidebarNavItem>
      </SidebarNavSection>
    </SidebarNav>
  );
}
