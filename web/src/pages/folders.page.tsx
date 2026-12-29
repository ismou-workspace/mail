import {
  callEntityOperation,
  callEntityOperationJson,
  entityKey,
  entityTarget,
  useAppSession,
  useUndoable,
} from '@ismou-workspace/app-react';
import {
  MAILBOX_OPERATIONS,
  MailboxCheckResultSchema,
  type MailFolderRole,
} from '@ismou-workspace/mail-contracts';
import {
  Badge,
  DocumentTitle,
  Empty,
  GroupTitle,
  IconButton,
  List,
  Menu,
  type MenuItem,
  Row,
  usePageTitle,
} from '@ismou-workspace/ui';
import {
  ArchiveIcon,
  ClockIcon,
  DotsThreeIcon,
  HouseIcon,
  type Icon,
  PencilSimpleIcon,
  PlugIcon,
  PlusIcon,
  ProhibitIcon,
  StackIcon,
  TrashIcon,
  UsersIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../app.paths';
import { useMailFolders } from '../features/actions/use-folders';
import { refreshMail } from '../features/emails/use-emails';
import { FolderNameDialog } from '../features/folders/folder-dialogs';
import { type CommonFolder, commonFolders } from '../features/folders/folder-paths';
import { useFolderChanges } from '../features/folders/use-folder-changes';
import { MailboxShare } from '../features/mailboxes/mailbox-share';
import { useSettingsUrl } from '../features/mailboxes/settings-url';
import {
  type MailboxEntity,
  mailboxOfKey,
  useMailboxAbilities,
  useMailboxes,
} from '../features/mailboxes/use-mailboxes';
import { useMailDisplay } from '../features/places/mail-display';
import { FIXED_FOLDERS, type FixedFolder } from '../features/places/places';
import { listAddress } from '../features/places/use-mail-location';
import { MailFrame } from '../features/shell/mail-frame';
import { useFailure } from '../features/shell/use-failure';
import { useMessages } from '../translations';

/** The icon of each folder the person doesn't name: what it holds. */
const FIXED_ICONS: Record<FixedFolder, Icon> = {
  archive: ArchiveIcon,
  drafts: PencilSimpleIcon,
  scheduled: ClockIcon,
  spam: ProhibitIcon,
  trash: TrashIcon,
};

function Page() {
  const t = useMessages();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const data = useMailboxes();
  const { account } = useAppSession();
  const abilitiesOf = useMailboxAbilities();
  const settings = useSettingsUrl();
  const queryClient = useQueryClient();
  const { done } = useUndoable();
  const fail = useFailure();
  const changes = useFolderChanges();
  const display = useMailDisplay({ mailboxes: data.mailboxes });
  const [editing, setEditing] = useState<{ folder?: CommonFolder }>();
  const [sharing, setSharing] = useState<MailboxEntity>();
  usePageTitle(t.places.folders);

  const chosen = mailboxOfKey(data.mailboxes, params.get(MAIL_WEB_PARAMS.mailbox));
  const listed = chosen ? [chosen] : data.mailboxes;
  const foldersOf = useMailFolders(data.mailboxes);
  const common = commonFolders(listed.map((mailbox) => ({ mailbox, folders: foldersOf(mailbox) })));
  const manageable = listed.filter(
    (mailbox) => mailbox.data.capabilities.manageFolders && abilitiesOf(mailbox).write,
  );
  const open = (place: Parameters<typeof listAddress>[0], mailbox = chosen) =>
    navigate(listAddress(place, mailbox ? { mailboxKey: entityKey(mailbox) } : {}));

  const visibility = async (mailbox: MailboxEntity) => {
    const set = async (visible: boolean) => {
      await callEntityOperation(entityTarget(mailbox), MAILBOX_OPERATIONS.visibility, {
        method: 'PUT',
        body: { visible },
      });
      await refreshMail(queryClient);
    };
    try {
      const visible = !mailbox.data.visible;
      await set(visible);
      done({
        message: visible ? t.folders.shown : t.folders.hidden,
        undo: () => set(!visible),
      });
    } catch (error) {
      fail(error);
    }
  };
  const check = async (mailbox: MailboxEntity) => {
    try {
      const result = await callEntityOperationJson(
        entityTarget(mailbox),
        MAILBOX_OPERATIONS.check,
        MailboxCheckResultSchema,
      );
      await refreshMail(queryClient);
      done({
        message:
          result.state === 'ok' ? t.folders.checked(result.newEmails) : (result.message ?? ''),
      });
    } catch (error) {
      fail(error);
    }
  };

  const mailboxMenu = (mailbox: MailboxEntity): MenuItem[] => [
    {
      id: 'visibility',
      label: mailbox.data.visible ? t.folders.hide : t.folders.show,
      onSelect: () => void visibility(mailbox),
    },
    ...(mailbox.data.source === 'imap'
      ? [{ id: 'check', label: t.folders.check, onSelect: () => void check(mailbox) }]
      : []),
    ...(abilitiesOf(mailbox).share
      ? [{ id: 'share', label: t.folders.share, onSelect: () => setSharing(mailbox) }]
      : []),
    ...(mailbox.ownerId === account.id
      ? [
          {
            id: 'settings',
            label: t.folders.settings,
            onSelect: () => window.location.assign(settings('mailbox', mailbox.id)),
          },
        ]
      : []),
  ];

  const unreadOf = (mailbox: MailboxEntity) => mailbox.data.unread ?? 0;
  const note = (mailbox: MailboxEntity) => {
    const provider = data.providers.find((one) => one.id === mailbox.providerId);
    if (mailbox.data.status.state === 'error') return t.folders.attention;
    if (provider && !provider.available) return t.folders.silent;
    if (!mailbox.data.visible) return t.folders.isHidden;
    return undefined;
  };
  const unreadBadge = (count: number) =>
    count > 0 ? <Badge tone="tint">{t.folders.unread(count)}</Badge> : undefined;
  const totalOf = (role: MailFolderRole) =>
    listed.reduce(
      (total, mailbox) =>
        total + (foldersOf(mailbox).find((folder) => folder.role === role)?.total ?? 0),
      0,
    );

  /** A mailbox: its kind, who it is shared with or where it lives, what is unread. */
  const mailboxRow = (mailbox: MailboxEntity) => {
    const provider = data.providers.find((one) => one.id === mailbox.providerId);
    const shared = mailbox.ownerId !== account.id;
    const hosted = mailbox.data.source === 'hosted';
    return (
      <Row
        key={entityKey(mailbox)}
        media={{ icon: shared ? UsersIcon : hosted ? HouseIcon : PlugIcon }}
        title={mailbox.data.address}
        detail={
          note(mailbox) ??
          (shared ? t.folders.sharedWith : hosted ? t.folders.onServer : provider?.name)
        }
        end={unreadBadge(unreadOf(mailbox))}
        current={mailbox === chosen}
        onOpen={() => open({ id: 'inbox' }, mailbox)}
        // A visible button, so a touch reaches the mailbox's actions; a right click too.
        actions={
          <Menu
            align="end"
            items={mailboxMenu(mailbox)}
            trigger={
              <IconButton
                icon={DotsThreeIcon}
                weight="bold"
                label={t.common.actionsFor(mailbox.data.address)}
              />
            }
          />
        }
        menu={mailboxMenu(mailbox)}
      />
    );
  };
  const fixedRow = (id: FixedFolder) => (
    <Row
      key={id}
      media={{ icon: FIXED_ICONS[id], tint: 'blue' }}
      title={t.places[id]}
      detail={id === 'scheduled' ? undefined : t.folders.count(totalOf(id))}
      chevron
      onOpen={() => open({ id })}
    />
  );
  /** Folders of one's own: the menu of those manageable, under three dots. */
  const folderRow = (folder: CommonFolder) => {
    const editable = folder.in.every(({ mailbox }) => manageable.includes(mailbox));
    return (
      <Row
        key={folder.path}
        media={{ kind: 'folder' }}
        title={folder.path.split('/').join(' / ')}
        detail={t.folders.count(folder.total)}
        chevron
        onOpen={() => open({ id: 'folder', path: folder.path })}
        actions={
          editable ? (
            <Menu
              align="end"
              items={[
                {
                  id: 'rename',
                  label: t.folders.renameAction,
                  onSelect: () => setEditing({ folder }),
                },
                {
                  id: 'delete',
                  label: t.common.delete,
                  danger: true,
                  onSelect: () => void changes.remove(folder),
                },
              ]}
              trigger={
                <IconButton
                  icon={DotsThreeIcon}
                  weight="bold"
                  label={t.common.actionsFor(folder.path)}
                />
              }
            />
          ) : undefined
        }
      />
    );
  };

  return (
    <MailFrame top="folders" tools={display.tools}>
      {data.mailboxes.length > 1 && (
        <section aria-label={t.folders.mailboxes}>
          <GroupTitle>{t.folders.mailboxes}</GroupTitle>
          <List className="max-w-140">
            <Row
              media={{ icon: StackIcon }}
              title={t.places.all}
              end={unreadBadge(data.mailboxes.reduce((total, one) => total + unreadOf(one), 0))}
              current={!chosen}
              onOpen={() => navigate(MAIL_WEB_PATHS.inbox)}
            />
            {data.mailboxes.map(mailboxRow)}
          </List>
        </section>
      )}
      <section aria-label={t.places.folders}>
        <GroupTitle>{t.places.folders}</GroupTitle>
        <List className="max-w-140">{FIXED_FOLDERS.map(fixedRow)}</List>
      </section>
      <section aria-label={t.folders.yours}>
        <GroupTitle>{t.folders.yours}</GroupTitle>
        {common.length === 0 && manageable.length === 0 && (
          <Empty title={t.folders.none}>{t.folders.noneText}</Empty>
        )}
        {(common.length > 0 || manageable.length > 0) && (
          <List className="max-w-140">
            {common.map(folderRow)}
            {manageable.length > 0 && (
              <Row
                media={{ icon: PlusIcon }}
                title={t.actions.newFolder}
                onOpen={() => setEditing({})}
              />
            )}
          </List>
        )}
      </section>
      {editing && (
        <FolderNameDialog
          {...(editing.folder && { folder: editing.folder })}
          folders={common}
          onClose={() => setEditing(undefined)}
          onSubmit={(name) =>
            void (editing.folder
              ? changes.rename(editing.folder, name)
              : changes.create(manageable, name))
          }
        />
      )}
      {sharing && <MailboxShare mailbox={sharing} onClose={() => setSharing(undefined)} />}
    </MailFrame>
  );
}

export function FoldersPage() {
  return (
    <DocumentTitle appName="Mail">
      <Page />
    </DocumentTitle>
  );
}
