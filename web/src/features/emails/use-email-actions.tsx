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
  useDeleteEmail,
  useUpdateEmail,
} from './use-emails';

/** The mailbox an email lies in, among the account's. */
export function mailboxOfEmail(
  mailboxes: readonly MailboxEntity[] | undefined,
  email: Pick<EmailEntity, 'providerId' | 'ownerId' | 'data'>,
): MailboxEntity | undefined {
  return mailboxes?.find(
    (mailbox) =>
      mailbox.providerId === email.providerId &&
      mailbox.ownerId === email.ownerId &&
      mailbox.id === email.data.mailboxId,
  );
}

/** A change to several emails at once: a mark, a move (to a role's folder, or one folder). */
export type ManyChange =
  | 'read'
  | 'unread'
  | 'flag'
  | 'unflag'
  | 'archive'
  | 'inbox'
  | 'spam'
  | 'trash'
  | { folder: string };

/** Folders emails stay in: a draft until it is sent, what was sent. Nothing moves in or out. */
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
 * What can be done to emails, by what their mailbox's provider and the account's permissions
 * allow: mark, flag, file, trash, delete for good, download.
 */
export function useEmailActions() {
  const t = useMessages().actions;
  const folderName = useFolderName();
  const mailboxes = useMailboxes();
  const folders = useAllFolders(mailboxes.data?.entities);
  const can = useEntityAbility();
  const types = useEntityTypes();
  const emailType = types?.get(EMAIL_TYPE_ID);
  const mailboxType = types?.get(MAILBOX_TYPE_ID);
  const update = useUpdateEmail();
  const bulk = useBulkChange();
  const remove = useDeleteEmail();

  function contextOf(email: EmailEntity) {
    const mailbox = mailboxOfEmail(mailboxes.data?.entities, email);
    const list = mailbox ? (folders.get(entityKey(mailbox)) ?? []) : [];
    const roleOf = (role: MailFolderRole) => list.find((folder) => folder.role === role);
    const provider = mailbox && providerOf(mailboxes.data?.providers, mailbox);
    const writable =
      mailbox !== undefined &&
      can(email, emailType, provider, 'update') &&
      can(mailbox, mailboxType, provider, MAILBOX_OPERATIONS.bulk);
    const inRole = (role: MailFolderRole) => {
      const folder = roleOf(role);
      return folder !== undefined && email.data.folders.includes(folder.id);
    };
    const draft = email.data.draft || inRole('drafts');
    /** It stays where it is: a draft, or what was sent. */
    const fixed = draft || inRole('sent');
    /** A draft is deleted, never trashed. */
    const deletable = draft && can(email, emailType, provider, 'delete');
    /** In the trash: restored, or deleted for good, never trashed again. */
    const trashed = inRole('trash');
    /** It may be deleted for good: from the trash or the spam. */
    const forever =
      writable &&
      (trashed || inRole('spam')) &&
      mailbox.data.capabilities.deleteForever &&
      can(email, emailType, provider, 'delete');
    return {
      mailbox,
      list,
      roleOf,
      writable,
      inRole,
      provider,
      draft,
      fixed,
      deletable,
      trashed,
      forever,
    };
  }

  const move = (email: EmailEntity, folder: string) => {
    const { mailbox } = contextOf(email);
    if (mailbox) bulk.mutate({ mailbox, emails: [email], action: 'move', folder });
  };

  /**
   * Whether emails may be dropped in a folder: every one of them in its mailbox, writable, not
   * fixed (a draft, what was sent) nor there already; never into drafts or sent.
   */
  const canMoveInto = (
    mailbox: MailboxEntity,
    folder: MailFolder,
    emails: readonly EmailEntity[],
  ) =>
    emails.length > 0 &&
    !(folder.role && FIXED_ROLES.includes(folder.role)) &&
    emails.every((email) => {
      const context = contextOf(email);
      return (
        context.writable &&
        !context.fixed &&
        context.mailbox !== undefined &&
        entityKey(context.mailbox) === entityKey(mailbox) &&
        !email.data.folders.includes(folder.id)
      );
    });

  /** Whether a mailbox's trash may be emptied. */
  const canEmptyTrash = (mailbox: MailboxEntity) =>
    mailbox.data.capabilities.deleteForever &&
    can(
      mailbox,
      mailboxType,
      providerOf(mailboxes.data?.providers, mailbox),
      MAILBOX_OPERATIONS.emptyFolder,
    );

  /** Emails dropped in a folder of their mailbox: the trash trashes them, others take them. */
  const moveInto = (mailbox: MailboxEntity, folder: MailFolder, emails: readonly EmailEntity[]) =>
    bulk.mutate(
      folder.role === 'trash'
        ? { mailbox, emails, action: 'trash' }
        : { mailbox, emails, action: 'move', folder: folder.id },
    );

  const actions = {
    contextOf,
    canEmptyTrash,
    canMoveInto,
    moveInto,
    markSeen: (email: EmailEntity, seen: boolean) => update.mutate({ email, change: { seen } }),
    flag: (email: EmailEntity, flagged: boolean) => update.mutate({ email, change: { flagged } }),
    move,
    archive: (email: EmailEntity) => {
      const context = contextOf(email);
      const archive = context.roleOf('archive');
      if (archive && !context.fixed) move(email, archive.id);
    },
    /** To the trash; a draft, or what the trash holds, is deleted. */
    trash: (email: EmailEntity) => {
      const { mailbox, draft, deletable, trashed, forever } = contextOf(email);
      if (draft || trashed) {
        if (deletable || forever) remove.mutate(email);
      } else if (mailbox) bulk.mutate({ mailbox, emails: [email], action: 'trash' });
    },
    deleteForever: (email: EmailEntity) => remove.mutate(email),
    error: update.error ?? bulk.error ?? remove.error,
  };

  /**
   * One change to several emails, mailbox by mailbox, each email only where it applies: marks to
   * the writable ones; a move to those not fixed nor there already (by the folder's role in each
   * mailbox); the trash takes the others, while a draft, or what the trash holds, is deleted.
   */
  async function applyMany(emails: readonly EmailEntity[], change: ManyChange) {
    const groups = new Map<string, { mailbox: MailboxEntity; emails: EmailEntity[] }>();
    for (const email of emails) {
      const { mailbox, writable } = contextOf(email);
      if (!mailbox || !writable) continue;
      const key = entityKey(mailbox);
      const group = groups.get(key) ?? { mailbox, emails: [] };
      group.emails.push(email);
      groups.set(key, group);
    }
    for (const { mailbox, emails: group } of groups.values()) {
      if (change === 'read' || change === 'unread' || change === 'flag' || change === 'unflag') {
        await bulk.mutateAsync({ mailbox, emails: group, action: change });
      } else if (change === 'trash') {
        const gone = group.filter((email) => {
          const context = contextOf(email);
          return context.draft ? context.deletable : context.trashed && context.forever;
        });
        const trashed = group.filter((email) => {
          const context = contextOf(email);
          return !context.draft && !context.trashed;
        });
        if (gone.length > 0) await bulk.mutateAsync({ mailbox, emails: gone, action: 'delete' });
        if (trashed.length > 0)
          await bulk.mutateAsync({ mailbox, emails: trashed, action: 'trash' });
      } else {
        const list = folders.get(entityKey(mailbox)) ?? [];
        const folder =
          typeof change === 'string'
            ? list.find((item) => item.role === change)
            : list.find((item) => item.id === change.folder);
        if (!folder) continue;
        const movable = group.filter((email) => canMoveInto(mailbox, folder, [email]));
        if (movable.length > 0) moveInto(mailbox, folder, movable);
      }
    }
  }

  /** What applies to every one of several emails (a row's menu on the picked ones). */
  function menuForMany(emails: readonly EmailEntity[]): EntityMenuAction[] {
    const contexts = emails.map(contextOf);
    if (contexts.length === 0 || !contexts.every((context) => context.writable)) return [];
    const run = (change: ManyChange) => () => void applyMany(emails, change);
    const every = (test: (context: (typeof contexts)[number]) => boolean) => contexts.every(test);
    /** Each email may go to its mailbox's folder of that role, none being there already. */
    const toRole = (role: MailFolderRole) =>
      every((context) => !context.fixed && !!context.roleOf(role) && !context.inRole(role));
    const menu: EntityMenuAction[] = [];
    if (emails.some((email) => !email.data.seen)) {
      menu.push({
        id: 'read',
        label: t.markRead,
        icon: <EnvelopeOpenIcon />,
        onSelect: run('read'),
      });
    }
    if (emails.some((email) => email.data.seen)) {
      menu.push({
        id: 'unread',
        label: t.markUnread,
        icon: <EnvelopeSimpleIcon />,
        onSelect: run('unread'),
      });
    }
    const allFlagged = emails.every((email) => email.data.flagged);
    menu.push({
      id: 'flag',
      label: allFlagged ? t.unflag : t.flag,
      icon: <StarIcon />,
      onSelect: run(allFlagged ? 'unflag' : 'flag'),
    });
    if (toRole('archive')) {
      menu.push({
        id: 'archive',
        label: t.archive,
        icon: <ArchiveIcon />,
        onSelect: run('archive'),
      });
    }
    if (toRole('inbox')) {
      menu.push({
        id: 'inbox',
        label: every((context) => context.inRole('spam'))
          ? t.notSpam
          : every((context) => context.trashed)
            ? t.restore
            : t.toInbox,
        icon: <TrayIcon />,
        onSelect: run('inbox'),
      });
    }
    if (toRole('spam')) {
      menu.push({ id: 'spam', label: t.spam, icon: <WarningOctagonIcon />, onSelect: run('spam') });
    }
    // Moved elsewhere only together, from one mailbox.
    const [first] = contexts;
    const mailbox = first?.mailbox;
    if (mailbox && every((context) => context.mailbox === mailbox)) {
      const targets = sortFolders(first.list).filter((folder) =>
        canMoveInto(mailbox, folder, emails),
      );
      if (targets.length > 0) {
        menu.push({
          id: 'move',
          label: t.moveTo,
          icon: <FolderSimpleIcon />,
          choices: targets.map((folder) => ({
            id: folder.id,
            label: folderName(folder),
            onSelect: run({ folder: folder.id }),
          })),
        });
      }
    }
    if (every((context) => context.trashed && context.forever)) {
      menu.push({
        id: 'delete',
        label: t.deleteForever,
        icon: <TrashIcon />,
        destructive: true,
        onSelect: run('trash'),
      });
    } else if (every((context) => context.draft && context.deletable)) {
      menu.push({
        id: 'delete',
        label: t.deleteDraft,
        icon: <TrashIcon />,
        destructive: true,
        onSelect: run('trash'),
      });
    } else if (every((context) => !context.trashed && (!context.draft || context.deletable))) {
      menu.push({
        id: 'trash',
        label: t.trash,
        icon: <TrashIcon />,
        destructive: true,
        onSelect: run('trash'),
      });
    }
    return menu;
  }

  /** The menu of an email, in a row or in the reader (which alone offers to download it). */
  function menuFor(email: EmailEntity, { download = false } = {}): EntityMenuAction[] {
    const context = contextOf(email);
    const menu: EntityMenuAction[] = [];
    if (context.writable) {
      menu.push(
        email.data.seen
          ? {
              id: 'unread',
              label: t.markUnread,
              icon: <EnvelopeSimpleIcon />,
              onSelect: () => actions.markSeen(email, false),
            }
          : {
              id: 'read',
              label: t.markRead,
              icon: <EnvelopeOpenIcon />,
              onSelect: () => actions.markSeen(email, true),
            },
        {
          id: 'flag',
          label: email.data.flagged ? t.unflag : t.flag,
          icon: <StarIcon />,
          onSelect: () => actions.flag(email, !email.data.flagged),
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
          onSelect: () => move(email, archive.id),
        });
      }
      const inbox = context.roleOf('inbox');
      if (inbox && !context.inRole('inbox')) {
        menu.push({
          id: 'inbox',
          label: context.inRole('spam') ? t.notSpam : context.trashed ? t.restore : t.toInbox,
          icon: <TrayIcon />,
          onSelect: () => move(email, inbox.id),
        });
      }
      const spam = context.roleOf('spam');
      if (spam && !context.inRole('spam')) {
        menu.push({
          id: 'spam',
          label: t.spam,
          icon: <WarningOctagonIcon />,
          onSelect: () => move(email, spam.id),
        });
      }
      const targets = sortFolders(context.list).filter(
        (folder) =>
          !email.data.folders.includes(folder.id) &&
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
            onSelect: () => move(email, folder.id),
          })),
        });
      }
    }
    if (download) {
      menu.push({
        id: 'download',
        label: t.download,
        icon: <DownloadSimpleIcon />,
        onSelect: () => {
          window.location.assign(rawUrl(email));
        },
      });
    }
    if (context.draft) {
      if (context.deletable) {
        menu.push({
          id: 'delete',
          label: t.deleteDraft,
          icon: <TrashIcon />,
          destructive: true,
          onSelect: () => actions.deleteForever(email),
        });
      }
    } else if (context.forever) {
      menu.push({
        id: 'delete',
        label: t.deleteForever,
        icon: <TrashIcon />,
        destructive: true,
        onSelect: () => actions.deleteForever(email),
      });
    } else if (context.writable && !context.trashed) {
      menu.push({
        id: 'trash',
        label: t.trash,
        icon: <TrashIcon />,
        destructive: true,
        onSelect: () => actions.trash(email),
      });
    }
    return menu;
  }

  /** The menu of what is picked: one email's own, or what applies to all of several. */
  function menuForItems(emails: readonly EmailEntity[]): EntityMenuAction[] {
    const [only] = emails;
    if (only && emails.length === 1) return menuFor(only);
    return menuForMany(emails);
  }

  return {
    ...actions,
    applyMany,
    menuFor,
    menuForItems,
    mailboxes: mailboxes.data,
    folders,
  };
}
