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
  Button,
  DocumentTitle,
  Empty,
  type FileEntry,
  FileList,
  GroupTitle,
  type MenuItem,
  usePageTitle,
} from '@ismou-workspace/ui';
import { PlusIcon } from '@phosphor-icons/react';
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
import { FIXED_FOLDERS } from '../features/places/places';
import { listAddress } from '../features/places/use-mail-location';
import { MailFrame } from '../features/shell/mail-frame';
import { useFailure } from '../features/shell/use-failure';
import { useMessages } from '../translations';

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
  const entry = (
    values: Pick<FileEntry, 'id' | 'name' | 'size' | 'media' | 'onOpen'> & Partial<FileEntry>,
  ) => ({
    place: '',
    day: '',
    ...values,
  });
  const mailboxRows: FileEntry[] = [
    entry({
      id: 'all',
      name: t.places.all,
      size: t.folders.unread(data.mailboxes.reduce((total, one) => total + unreadOf(one), 0)),
      media: { person: { name: t.places.all } },
      onOpen: () => navigate(MAIL_WEB_PATHS.inbox),
    }),
    ...data.mailboxes.map((mailbox) =>
      entry({
        id: entityKey(mailbox),
        name: mailbox.data.address,
        place: mailbox.ownerId === account.id ? '' : t.folders.sharedWith,
        day: note(mailbox) ?? '',
        size: t.folders.unread(unreadOf(mailbox)),
        media: { person: { name: mailbox.data.address } },
        onOpen: () => open({ id: 'inbox' }, mailbox),
        actions: mailboxMenu(mailbox),
      }),
    ),
  ];
  const totalOf = (role: MailFolderRole) =>
    listed.reduce(
      (total, mailbox) =>
        total + (foldersOf(mailbox).find((folder) => folder.role === role)?.total ?? 0),
      0,
    );
  const fixedRows: FileEntry[] = FIXED_FOLDERS.map((id) =>
    entry({
      id,
      name: t.places[id],
      size: id === 'scheduled' ? '' : t.folders.count(totalOf(id)),
      media: { kind: 'folder' },
      onOpen: () => open({ id }),
    }),
  );
  const ownRows: FileEntry[] = common.map((folder) =>
    entry({
      id: folder.path,
      name: folder.path.split('/').join(' / '),
      size: t.folders.count(folder.total),
      media: { kind: 'folder' },
      onOpen: () => open({ id: 'folder', path: folder.path }),
      ...(folder.in.every(({ mailbox }) => manageable.includes(mailbox)) && {
        actions: [
          { id: 'rename', label: t.folders.renameAction, onSelect: () => setEditing({ folder }) },
          {
            id: 'delete',
            label: t.common.delete,
            danger: true,
            onSelect: () => void changes.remove(folder),
          },
        ],
      }),
    }),
  );

  return (
    <MailFrame top="folders">
      {data.mailboxes.length > 1 && (
        <section aria-label={t.folders.mailboxes}>
          <GroupTitle>{t.folders.mailboxes}</GroupTitle>
          <FileList files={mailboxRows} />
        </section>
      )}
      <section aria-label={t.places.folders}>
        <GroupTitle>{t.places.folders}</GroupTitle>
        <FileList files={fixedRows} />
      </section>
      <section aria-label={t.folders.yours}>
        <GroupTitle>{t.folders.yours}</GroupTitle>
        {ownRows.length > 0 ? (
          <FileList files={ownRows} />
        ) : (
          <Empty title={t.folders.none}>{t.folders.noneText}</Empty>
        )}
        {manageable.length > 0 && (
          <Button icon={PlusIcon} onClick={() => setEditing({})} className="mt-3">
            {t.actions.newFolder}
          </Button>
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
