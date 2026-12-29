import {
  callEntityOperationJson,
  entityKey,
  entityTarget,
  useAppSession,
  useSetCompactRows,
  useUndoable,
} from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS, MailBulkResultSchema } from '@ismou-workspace/mail-contracts';
import { Display, FilterTags, type MenuItem } from '@ismou-workspace/ui';
import {
  ArrowBendUpLeftIcon,
  ChecksIcon,
  EnvelopeSimpleIcon,
  PaperclipIcon,
  RowsIcon,
  StackIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useMessages } from '../../translations';
import { type EmailList, refreshMail } from '../emails/use-emails';
import { type MailboxEntity, useMailboxAbilities } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';
import type { Place } from './places';
import { type ListFilter, useMailLocation } from './use-mail-location';

const FILTER_ICONS = {
  unread: EnvelopeSimpleIcon,
  attachments: PaperclipIcon,
  reply: ArrowBendUpLeftIcon,
} as const;

/** The filters a list takes. */
export function filtersOf(place: Place): ListFilter[] {
  if (place.id === 'drafts' || place.id === 'scheduled') return [];
  const reply = place.id === 'inbox' || place.id === 'folder';
  return ['unread', 'attachments', ...(reply ? (['reply'] as const) : [])];
}

/** Marks everything unread in the list's folder of every writable mailbox listed. */
function useMarkAll(mailboxes: readonly MailboxEntity[]) {
  const t = useMessages();
  const { done } = useUndoable();
  const fail = useFailure();
  const queryClient = useQueryClient();
  return async (place: Place) => {
    const folder =
      place.id === 'folder' ? `name:${place.path}` : place.id === 'starred' ? 'inbox' : place.id;
    try {
      const marked = await Promise.all(
        mailboxes.map(async (mailbox) => ({
          mailbox,
          ids: (
            await callEntityOperationJson(
              entityTarget(mailbox),
              MAILBOX_OPERATIONS.markRead,
              MailBulkResultSchema,
              { body: { folder } },
            )
          ).done.map((one) => one.previousId),
        })),
      );
      await refreshMail(queryClient);
      done({
        message: t.display.marked,
        undo: async () => {
          await Promise.all(
            marked
              .filter(({ ids }) => ids.length > 0)
              .map(({ mailbox, ids }) =>
                callEntityOperationJson(
                  entityTarget(mailbox),
                  MAILBOX_OPERATIONS.bulk,
                  MailBulkResultSchema,
                  { body: { ids: ids.slice(0, 500), action: 'unread' } },
                ),
              ),
          );
          await refreshMail(queryClient);
        },
      });
    } catch (error) {
      fail(error);
    }
  };
}

/** What `Display` offers on a list, and the pills of what narrows it. */
export function useMailDisplay({
  mailboxes,
  list,
  extra = [],
}: {
  mailboxes: readonly MailboxEntity[];
  /** The list shown: none where no list is (the folders): no filters, no mark-all. */
  list?: EmailList;
  /** Lines of other features: the advanced search. */
  extra?: MenuItem[];
}) {
  const t = useMessages();
  const { preferences } = useAppSession();
  const setCompactRows = useSetCompactRows();
  const abilitiesOf = useMailboxAbilities();
  const { place, mailboxKey, only, show } = useMailLocation();
  const chosen = mailboxes.find((mailbox) => entityKey(mailbox) === mailboxKey);
  const listed = chosen ? [chosen] : mailboxes;
  const writable = listed.filter((mailbox) => abilitiesOf(mailbox).write);
  const markAll = useMarkAll(writable);
  const unread = (mailbox: MailboxEntity) => mailbox.data.unread ?? 0;
  const count = (total: number) => (total > 0 ? { hint: t.display.unreadCount(total) } : {});

  const allowed = list ? filtersOf(place) : [];
  const toggle = (filter: ListFilter) =>
    show(place, {
      only: only.includes(filter) ? only.filter((one) => one !== filter) : [...only, filter],
    });
  const showMailbox = (key: string | null) => show(place, { mailboxKey: key });

  const items: MenuItem[] = [
    ...(mailboxes.length > 1
      ? [
          {
            id: 'mailbox',
            label: t.display.mailbox,
            icon: TrayIcon,
            hint: chosen?.data.address ?? t.places.all,
            items: [
              {
                id: 'all',
                label: t.places.all,
                icon: StackIcon,
                checked: !chosen,
                ...count(mailboxes.reduce((total, one) => total + unread(one), 0)),
                onSelect: () => showMailbox(null),
              },
              ...mailboxes.map((mailbox) => ({
                id: entityKey(mailbox),
                label: mailbox.data.address,
                checked: mailbox === chosen,
                ...count(unread(mailbox)),
                onSelect: () => showMailbox(entityKey(mailbox)),
              })),
            ],
          },
        ]
      : []),
    ...extra,
    ...(allowed.length > 0
      ? [
          { heading: t.display.filter },
          ...allowed.map((filter) => ({
            id: filter,
            label: t.display[filter],
            icon: FILTER_ICONS[filter],
            checked: only.includes(filter),
            onSelect: () => toggle(filter),
          })),
        ]
      : []),
    { heading: t.display.rowHeight },
    ...([false, true] as const).map((compact) => ({
      id: compact ? 'compact' : 'comfortable',
      label: compact ? t.display.compact : t.display.comfortable,
      icon: RowsIcon,
      checked: preferences.compactRows === compact,
      onSelect: () => setCompactRows(compact),
    })),
    ...(writable.length > 0 &&
    list?.emails.some((email) => email.data.unread) &&
    place.id !== 'search'
      ? [
          'line' as const,
          {
            id: 'mark-all',
            label: t.display.markAll,
            icon: ChecksIcon,
            onSelect: () => void markAll(place),
          },
        ]
      : []),
  ];

  const tags = [
    ...(chosen
      ? [{ id: 'mailbox', label: chosen.data.address, onRemove: () => showMailbox(null) }]
      : []),
    ...only.map((filter) => ({
      id: filter,
      label: t.display[filter],
      icon: FILTER_ICONS[filter],
      onRemove: () => toggle(filter),
    })),
  ];

  return {
    tools: <Display items={items} active={only.length > 0 || chosen !== undefined} />,
    tags: <FilterTags tags={tags} className="mb-3" />,
  };
}
