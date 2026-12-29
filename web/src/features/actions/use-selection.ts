import { entityKey, useOpenBar, useUndoable } from '@ismou-workspace/app-react';
import { type Action, type MenuItem, useRowSelection } from '@ismou-workspace/ui';
import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  ChatCircleIcon,
  CheckSquareIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  FolderSimpleIcon,
  PlusIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { useEffect, useMemo } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import type { Place } from '../places/places';
import { useEmailDialogs } from './email-dialogs';
import { useMoveTargets } from './move-targets';
import { useEmailActions } from './use-email-actions';

/** How many emails one question to Artemis takes. */
const ASKED = 20;

/** The rows chosen in a list; what is no longer listed is no longer chosen. */
export function useEmailSelection(emails: readonly EmailEntity[]) {
  const keys = useMemo(() => emails.map(entityKey), [emails]);
  const selection = useRowSelection(keys);
  const { selected, select } = selection;
  useEffect(() => {
    const listed = [...selected].filter((key) => keys.includes(key));
    if (listed.length !== selected.size) select(listed);
  }, [keys, selected, select]);
  const chosen = emails.filter((email) => selected.has(entityKey(email)));
  return { selection, chosen, selectAll: () => select(keys) };
}

/** `off`: why it applies to none of the chosen ones. */
type BarAction = Action & { off?: string | undefined };

/** What the bar offers on the chosen emails: each applies where it can. */
export function useSelectionActions(
  place: Place,
  chosen: readonly EmailEntity[],
  { clear, selectAll }: { clear: () => void; selectAll: () => void },
) {
  const t = useMessages();
  const { apply, stateOf } = useEmailActions();
  const targetsOf = useMoveTargets();
  const dialogs = useEmailDialogs();
  const openBar = useOpenBar();
  const { done } = useUndoable();

  const states = chosen.map(stateOf);
  const movable = states.filter((state) => state.write && !state.fixed);
  const writable = states.some((state) => state.write);
  const change = (next: Parameters<typeof apply>[1]) => () => {
    clear();
    return apply(chosen, next);
  };

  const moves: MenuItem[] = [
    ...targetsOf(chosen).map((target) => ({
      id: target.folder,
      label: target.label,
      onSelect: () => {
        clear();
        void apply(chosen, { action: 'move', folder: target.folder, label: target.label });
      },
    })),
    {
      id: 'new-folder',
      label: t.actions.newFolder,
      icon: PlusIcon,
      onSelect: () => dialogs.newFolder(chosen, clear),
    },
  ];

  /** An action that suits none stays in its place; pressing it says why. */
  const unless = (off: string | undefined, action: BarAction): BarAction => {
    if (!off) return action;
    const { items: _, ...rest } = action;
    return { ...rest, off, onAct: () => done({ message: off }) };
  };
  const readOnly = writable ? undefined : t.actions.viewOnly;
  const unmovable = readOnly ?? (movable.length > 0 ? undefined : t.actions.cantMove);
  const anyUnread = chosen.some((email) => email.data.unread);
  const toInbox = movable.length > 0 && movable.every((state) => !state.inbox);

  const remove = unless(readOnly, {
    id: 'trash',
    label: t.actions.trash,
    icon: TrashIcon,
    danger: true,
    onAct: change({ action: 'trash' }),
  });
  let actions: BarAction[];
  if (place.id === 'trash') {
    actions = [
      unless(readOnly, {
        id: 'restore',
        label: t.actions.restore,
        icon: ArrowCounterClockwiseIcon,
        onAct: change({ action: 'restore' }),
      }),
      unless(states.some((state) => state.forever) ? undefined : (readOnly ?? t.actions.keptHere), {
        id: 'delete',
        label: t.actions.deleteForever,
        icon: TrashIcon,
        danger: true,
        onAct: () => dialogs.deleteForever(chosen, clear),
      }),
    ];
  } else if (place.id === 'drafts') {
    actions = [remove];
  } else {
    actions = [
      unless(unmovable, {
        id: 'archive',
        label: toInbox ? t.actions.toInbox : t.actions.archive,
        icon: toInbox ? TrayIcon : ArchiveIcon,
        onAct: change({ action: 'move', folder: toInbox ? 'inbox' : 'archive' }),
      }),
      unless(readOnly, {
        id: 'read',
        label: anyUnread ? t.actions.markRead : t.actions.markUnread,
        icon: anyUnread ? EnvelopeOpenIcon : EnvelopeSimpleIcon,
        onAct: change({ action: anyUnread ? 'read' : 'unread' }),
      }),
      remove,
      unless(unmovable, {
        id: 'move',
        label: t.actions.moveTo,
        icon: FolderSimpleIcon,
        onAct: () => {},
        items: moves,
      }),
    ];
  }

  const ask = () => {
    if (chosen.length > ASKED) done({ message: t.actions.askLimit(ASKED) });
    openBar({
      mode: 'ask',
      attach: chosen.slice(0, ASKED).map((email) => ({
        type: email.type,
        providerId: email.providerId,
        ownerId: email.ownerId,
        id: email.id,
        via: email.access.via,
        title: email.data.subject || t.list.noSubject,
        selected: true,
      })),
    });
  };

  // Select all leads; Artemis is asked from the three dots, as the others past the first four.
  return {
    actions: [
      { id: 'all', label: t.actions.selectAll, icon: CheckSquareIcon, onAct: selectAll },
      ...actions,
      { id: 'ask', label: t.ui.bar.ask, icon: ChatCircleIcon, onAct: ask },
    ],
  };
}
