import { useAppSession } from '@ismou-workspace/app-react';
import { CORE_PROTOCOL_PATHS } from '@ismou-workspace/contracts';
import { useLocale } from '@ismou-workspace/translations/react';
import type { MenuItem } from '@ismou-workspace/ui';
import {
  ArrowBendDoubleUpLeftIcon,
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  ArrowCounterClockwiseIcon,
  CalendarPlusIcon,
  CheckIcon,
  CodeIcon,
  DownloadSimpleIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  FolderSimpleIcon,
  NotePencilIcon,
  PaperclipIcon,
  PlusIcon,
  ProhibitIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { useMessages } from '../../translations';
import { useComposer } from '../compose/compose-context';
import { sameAddress } from '../compose/recipients';
import { attachmentUrl, type EmailEntity, rawUrl } from '../emails/use-emails';
import { useChangePreferences } from '../preferences/use-mail-preferences';
import { download, filesOf } from '../reader/attachment-files';
import { fileSize } from '../reader/attachments';
import { emlName } from '../reader/original-dialog';
import { useEmailDialogs } from './email-dialogs';
import { useMoveTargets } from './move-targets';
import { useEmailActions } from './use-email-actions';

/** Past this many folders, the menu searches them. */
export const SEARCHED_FOLDERS = 9;

/** More than one other person was written to: a reply to all says something else. */
export function repliesToAll(email: EmailEntity, own: readonly string[]): boolean {
  const others = [email.data.from, ...email.data.to, ...email.data.cc].filter(
    (one) => one && !own.some((address) => sameAddress(address, one.address)),
  );
  return new Set(others.map((one) => one?.address.toLowerCase())).size > 1;
}

/** A new event about an email, in whatever app keeps events. */
export function eventUrl(coreUrl: string, email: EmailEntity): string {
  const url = new URL(CORE_PROTOCOL_PATHS.open, coreUrl);
  url.searchParams.set(
    'url',
    `web+event:?${new URLSearchParams({
      title: email.data.subject,
      ...(email.data.from && { with: email.data.from.address }),
    })}`,
  );
  return url.href;
}

/** What may be done to one email: its "More" button and the right click of its row. */
export function useEmailMenu() {
  const t = useMessages();
  const locale = useLocale();
  const { coreUrl } = useAppSession();
  const composer = useComposer();
  const change = useChangePreferences();
  const dialogs = useEmailDialogs();
  const targetsOf = useMoveTargets();
  const { apply, stateOf } = useEmailActions();

  return (email: EmailEntity): MenuItem[] => {
    const state = stateOf(email);
    const { data } = email;
    const own = state.mailbox
      ? [state.mailbox.data.address, ...state.mailbox.data.aliases.map((one) => one.address)]
      : [];
    const mine = state.sent || state.draft;
    const reply = state.send && !mine && !state.trashed && !state.spam;
    const files = filesOf(email);
    const targets = targetsOf([email]);
    const save = (id: string, name: string) => () => download(attachmentUrl(email, id), name);

    const groups: MenuItem[][] = [
      state.draft && state.write
        ? [
            {
              id: 'edit',
              label: t.actions.editDraft,
              icon: NotePencilIcon,
              onSelect: () => composer.open({ kind: 'draft', email }),
            },
            {
              id: 'discard',
              label: t.actions.discardDraft,
              icon: TrashIcon,
              danger: true,
              onSelect: () => void apply([email], { action: 'trash' }),
            },
          ]
        : [],
      [
        ...(reply
          ? [
              {
                id: 'reply',
                label: t.actions.reply,
                icon: ArrowBendUpLeftIcon,
                shortcut: 'R',
                onSelect: () => composer.open({ kind: 'reply', email }),
              },
              ...(repliesToAll(email, own)
                ? [
                    {
                      id: 'reply-all',
                      label: t.actions.replyAll,
                      icon: ArrowBendDoubleUpLeftIcon,
                      shortcut: 'T',
                      onSelect: () => composer.open({ kind: 'reply-all', email }),
                    },
                  ]
                : []),
            ]
          : []),
        // Read only: still forwarded, from a mailbox of one's own.
        ...(!state.draft
          ? [
              {
                id: 'forward',
                label: t.actions.forward,
                icon: ArrowBendUpRightIcon,
                shortcut: 'F',
                onSelect: () => composer.open({ kind: 'forward', email }),
              },
            ]
          : []),
      ],
      [
        ...(files.length === 1 && files[0]
          ? [
              {
                id: 'file',
                label: t.actions.downloadAttachment,
                icon: PaperclipIcon,
                onSelect: save(files[0].id, files[0].name),
              },
            ]
          : files.length > 1
            ? [
                {
                  id: 'files',
                  label: t.reader.attachments,
                  icon: PaperclipIcon,
                  items: files.map((file) => ({
                    id: file.id,
                    label: file.name,
                    icon: DownloadSimpleIcon,
                    hint: fileSize(file.size, locale),
                    onSelect: save(file.id, file.name),
                  })),
                },
              ]
            : []),
        ...(state.write && !state.draft
          ? [
              data.unread
                ? {
                    id: 'read',
                    label: t.actions.markRead,
                    icon: EnvelopeOpenIcon,
                    shortcut: 'U',
                    onSelect: () => void apply([email], { action: 'read' }),
                  }
                : {
                    id: 'unread',
                    label: t.actions.markUnread,
                    icon: EnvelopeSimpleIcon,
                    shortcut: 'U',
                    onSelect: () => void apply([email], { action: 'unread' }),
                  },
            ]
          : []),
        ...(state.write && state.trashed
          ? [
              {
                id: 'restore',
                label: t.actions.restore,
                icon: ArrowCounterClockwiseIcon,
                onSelect: () => void apply([email], { action: 'restore' }),
              },
            ]
          : []),
        ...(targets.length > 0
          ? [
              {
                id: 'move',
                label: t.actions.moveTo,
                icon: FolderSimpleIcon,
                items: [
                  ...targets.map((target) => ({
                    id: target.folder,
                    label: target.label,
                    onSelect: () =>
                      void apply([email], {
                        action: 'move',
                        folder: target.folder,
                        label: target.label,
                      }),
                  })),
                  {
                    id: 'new-folder',
                    label: t.actions.newFolder,
                    icon: PlusIcon,
                    onSelect: () => dialogs.newFolder([email]),
                  },
                ],
              },
            ]
          : []),
        {
          id: 'event',
          label: t.actions.createEvent,
          icon: CalendarPlusIcon,
          onSelect: () => window.location.assign(eventUrl(coreUrl, email)),
        },
      ],
      state.write && !mine && !state.trashed
        ? [
            state.spam
              ? {
                  id: 'not-spam',
                  label: t.actions.notSpam,
                  icon: CheckIcon,
                  onSelect: () => {
                    const sender = data.from?.address.toLowerCase();
                    if (sender) void change({ blockedSenders: { remove: sender } });
                    void apply([email], { action: 'move', folder: 'inbox' });
                  },
                }
              : {
                  id: 'spam',
                  label: t.actions.spam,
                  icon: ProhibitIcon,
                  onSelect: () => void apply([email], { action: 'move', folder: 'spam' }),
                },
          ]
        : [],
      [
        {
          id: 'export',
          label: t.actions.export,
          icon: DownloadSimpleIcon,
          items: [
            {
              id: 'eml',
              label: t.reader.downloadEml,
              icon: DownloadSimpleIcon,
              onSelect: () => download(rawUrl(email), emlName(email)),
            },
            {
              id: 'original',
              label: t.actions.viewOriginal,
              icon: CodeIcon,
              onSelect: () => dialogs.viewOriginal(email),
            },
          ],
        },
      ],
      state.forever
        ? [
            {
              id: 'delete',
              label: t.actions.deleteForever,
              icon: TrashIcon,
              danger: true,
              onSelect: () => dialogs.deleteForever([email]),
            },
          ]
        : state.write && !state.trashed && !state.draft
          ? [
              {
                id: 'trash',
                label: t.actions.trash,
                icon: TrashIcon,
                danger: true,
                shortcut: 'Del',
                onSelect: () => void apply([email], { action: 'trash' }),
              },
            ]
          : [],
    ];
    return groups
      .filter((group) => group.length > 0)
      .flatMap((group, at) => (at === 0 ? group : ['line' as const, ...group]));
  };
}
