import {
  entityKey,
  entityOperationUrl,
  entityTarget,
  useEntityAbility,
  useEntityTypes,
} from '@ismou-workspace/app-react';
import {
  EMAIL_TYPE_ID,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailFolder,
  MailFolderListSchema,
  type MailFolderRole,
} from '@ismou-workspace/mail-contracts';
import type { EntityMenuAction } from '@ismou-workspace/ui';
import { fetchJson } from '@ismou-workspace/web-kit';
import {
  ArchiveIcon,
  DownloadSimpleIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  FolderSimpleIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
  WarningOctagonIcon,
} from '@phosphor-icons/react';
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useMessages } from '../../translations';
import { sortFolders, useFolderName } from '../mailboxes/folders';
import {
  foldersQueryKey,
  type MailboxEntity,
  providerOf,
  useMailboxes,
} from '../mailboxes/use-mailboxes';
import {
  type EmailEntity,
  rawUrl,
  useBulkChange,
  useDeleteMessage,
  useUpdateMessage,
} from './use-messages';

/** The mailbox a message lies in, among the account's. */
export function mailboxOfMessage(
  mailboxes: readonly MailboxEntity[] | undefined,
  message: Pick<EmailEntity, 'providerId' | 'ownerId' | 'data'>,
): MailboxEntity | undefined {
  return mailboxes?.find(
    (mailbox) =>
      mailbox.providerId === message.providerId &&
      mailbox.ownerId === message.ownerId &&
      mailbox.id === message.data.mailboxId,
  );
}

/** Folders messages stay in: a draft until it is sent, what was sent. Nothing moves in or out. */
export const FIXED_ROLES: readonly MailFolderRole[] = ['drafts', 'sent'];

/** The folders of every mailbox, by mailbox (`entityKey`). */
export function useAllFolders(mailboxes: readonly MailboxEntity[] | undefined) {
  const results = useQueries({
    queries: (mailboxes ?? []).map((mailbox) => ({
      queryKey: foldersQueryKey(mailbox),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchJson(
          entityOperationUrl(entityTarget(mailbox), MAILBOX_OPERATIONS.folders),
          MailFolderListSchema,
          { signal },
        ),
    })),
  });
  return useMemo(() => {
    const byMailbox = new Map<string, MailFolder[]>();
    (mailboxes ?? []).forEach((mailbox, index) => {
      const folders = results[index]?.data?.folders;
      if (folders) byMailbox.set(entityKey(mailbox), folders);
    });
    return byMailbox;
  }, [mailboxes, results]);
}

/**
 * What can be done to messages, by what their mailbox's provider and the account's permissions
 * allow: mark, flag, file, trash, delete for good, download.
 */
export function useMessageActions() {
  const t = useMessages().actions;
  const folderName = useFolderName();
  const mailboxes = useMailboxes();
  const folders = useAllFolders(mailboxes.data?.entities);
  const can = useEntityAbility();
  const types = useEntityTypes();
  const emailType = types?.get(EMAIL_TYPE_ID);
  const mailboxType = types?.get(MAILBOX_TYPE_ID);
  const update = useUpdateMessage();
  const bulk = useBulkChange();
  const remove = useDeleteMessage();

  function contextOf(message: EmailEntity) {
    const mailbox = mailboxOfMessage(mailboxes.data?.entities, message);
    const list = mailbox ? (folders.get(entityKey(mailbox)) ?? []) : [];
    const roleOf = (role: MailFolderRole) => list.find((folder) => folder.role === role);
    const provider = mailbox && providerOf(mailboxes.data?.providers, mailbox);
    const writable =
      mailbox !== undefined &&
      can(message, emailType, provider, 'update') &&
      can(mailbox, mailboxType, provider, MAILBOX_OPERATIONS.bulk);
    const inRole = (role: MailFolderRole) => {
      const folder = roleOf(role);
      return folder !== undefined && message.data.folders.includes(folder.id);
    };
    const draft = message.data.draft || inRole('drafts');
    /** It stays where it is: a draft, or what was sent. */
    const fixed = draft || inRole('sent');
    /** A draft is deleted, never trashed. */
    const deletable = draft && can(message, emailType, provider, 'delete');
    return { mailbox, list, roleOf, writable, inRole, provider, draft, fixed, deletable };
  }

  const move = (message: EmailEntity, folder: string) => {
    const { mailbox } = contextOf(message);
    if (mailbox) bulk.mutate({ mailbox, messages: [message], action: 'move', folder });
  };

  const actions = {
    contextOf,
    markSeen: (message: EmailEntity, seen: boolean) => update.mutate({ message, change: { seen } }),
    flag: (message: EmailEntity, flagged: boolean) =>
      update.mutate({ message, change: { flagged } }),
    move,
    archive: (message: EmailEntity) => {
      const context = contextOf(message);
      const archive = context.roleOf('archive');
      if (archive && !context.fixed) move(message, archive.id);
    },
    /** To the trash; a draft is deleted. */
    trash: (message: EmailEntity) => {
      const { mailbox, draft, deletable } = contextOf(message);
      if (draft) {
        if (deletable) remove.mutate(message);
      } else if (mailbox) bulk.mutate({ mailbox, messages: [message], action: 'trash' });
    },
    deleteForever: (message: EmailEntity) => remove.mutate(message),
    error: update.error ?? bulk.error ?? remove.error,
  };

  /** The menu of a message, in a row or in the reader. */
  function menuFor(message: EmailEntity): EntityMenuAction[] {
    const context = contextOf(message);
    const menu: EntityMenuAction[] = [];
    if (context.writable) {
      menu.push(
        message.data.seen
          ? {
              id: 'unread',
              label: t.markUnread,
              icon: <EnvelopeSimpleIcon />,
              onSelect: () => actions.markSeen(message, false),
            }
          : {
              id: 'read',
              label: t.markRead,
              icon: <EnvelopeOpenIcon />,
              onSelect: () => actions.markSeen(message, true),
            },
        {
          id: 'flag',
          label: message.data.flagged ? t.unflag : t.flag,
          icon: <StarIcon />,
          onSelect: () => actions.flag(message, !message.data.flagged),
        },
      );
    }
    // Drafts and what was sent stay in their folder.
    if (context.writable && !context.fixed) {
      const archive = context.roleOf('archive');
      if (archive && !context.inRole('archive')) {
        menu.push({
          id: 'archive',
          label: t.archive,
          icon: <ArchiveIcon />,
          onSelect: () => move(message, archive.id),
        });
      }
      const inbox = context.roleOf('inbox');
      if (inbox && !context.inRole('inbox')) {
        menu.push({
          id: 'inbox',
          label: context.inRole('spam') ? t.notSpam : t.toInbox,
          icon: <TrayIcon />,
          onSelect: () => move(message, inbox.id),
        });
      }
      const spam = context.roleOf('spam');
      if (spam && !context.inRole('spam')) {
        menu.push({
          id: 'spam',
          label: t.spam,
          icon: <WarningOctagonIcon />,
          onSelect: () => move(message, spam.id),
        });
      }
      const targets = sortFolders(context.list).filter(
        (folder) =>
          !message.data.folders.includes(folder.id) &&
          !(folder.role && FIXED_ROLES.includes(folder.role)),
      );
      if (targets.length > 0) {
        menu.push({
          id: 'move',
          label: t.moveTo,
          icon: <FolderSimpleIcon />,
          choices: targets.map((folder) => ({
            id: folder.id,
            label: folderName(folder),
            onSelect: () => move(message, folder.id),
          })),
        });
      }
    }
    menu.push({
      id: 'download',
      label: t.download,
      icon: <DownloadSimpleIcon />,
      onSelect: () => {
        window.location.assign(rawUrl(message));
      },
    });
    if (context.draft) {
      if (context.deletable) {
        menu.push({
          id: 'delete',
          label: t.deleteDraft,
          icon: <TrashIcon />,
          destructive: true,
          onSelect: () => actions.deleteForever(message),
        });
      }
    } else if (context.writable) {
      const forever =
        (context.inRole('trash') || context.inRole('spam')) &&
        context.mailbox?.data.capabilities.deleteForever &&
        can(message, emailType, context.provider, 'delete');
      menu.push(
        forever
          ? {
              id: 'delete',
              label: t.deleteForever,
              icon: <TrashIcon />,
              destructive: true,
              onSelect: () => actions.deleteForever(message),
            }
          : {
              id: 'trash',
              label: t.trash,
              icon: <TrashIcon />,
              destructive: true,
              onSelect: () => actions.trash(message),
            },
      );
    }
    return menu;
  }

  return { ...actions, menuFor, mailboxes: mailboxes.data, folders };
}
