import { entityKey, usePlatformShortcuts } from '@ismou-workspace/app-react';
import { useRef } from 'react';
import { useNavigate } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useComposer } from '../compose/compose-context';
import type { EmailEntity } from '../emails/use-emails';
import { useEmailDialogs } from './email-dialogs';
import { useEmailActions } from './use-email-actions';

/** How long `G` waits for where to go. */
const GOING = 1500;

const focused = () =>
  (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-email]')?.dataset
    .email;

/** The keys of the mail: on the focused row, else the email open. */
export function useMailKeys({
  emails,
  open,
  chosen,
  onOpen,
  clear,
}: {
  emails: readonly EmailEntity[];
  open: EmailEntity | undefined;
  chosen: readonly EmailEntity[];
  onOpen: (email: EmailEntity) => void;
  clear: () => void;
}) {
  const t = useMessages();
  const navigate = useNavigate();
  const composer = useComposer();
  const dialogs = useEmailDialogs();
  const { apply, stateOf } = useEmailActions();
  const going = useRef(0);

  const current = () => emails.find((email) => entityKey(email) === focused()) ?? open;
  /** The chosen rows, or else the one the keys are on. */
  const acted = () => {
    if (chosen.length > 0) return chosen;
    const one = current();
    return one ? [one] : [];
  };
  const step = (by: number) => {
    const on = current();
    const at = on ? emails.findIndex((email) => entityKey(email) === entityKey(on)) : -1;
    const next = emails[at < 0 ? 0 : Math.min(emails.length - 1, Math.max(0, at + by))];
    if (!next) return;
    if (open) onOpen(next);
    document
      .querySelector<HTMLElement>(`[data-email="${CSS.escape(entityKey(next))}"] button`)
      ?.focus();
  };
  const goes = (path: string) => {
    const waiting = Date.now() - going.current < GOING;
    going.current = 0;
    if (waiting) navigate(path);
    return waiting;
  };
  const answer = (kind: 'reply' | 'reply-all' | 'forward') => {
    const email = current();
    if (!email) return;
    const state = stateOf(email);
    if (kind === 'forward' ? !state.draft : state.send && !state.fixed && !state.trashed) {
      composer.open({ kind, email });
    }
  };

  usePlatformShortcuts(
    [
      { keys: 'R', label: t.actions.reply, run: () => answer('reply') },
      { keys: 'T', label: t.actions.replyAll, run: () => answer('reply-all') },
      {
        keys: 'F',
        label: t.actions.forward,
        run: () => {
          if (!goes(MAIL_WEB_PATHS.folders)) answer('forward');
        },
      },
      {
        keys: 'E',
        label: t.actions.archive,
        run: () => {
          if (goes(MAIL_WEB_PATHS.sent)) return;
          const all = acted();
          const back = all.length > 0 && all.every((email) => !stateOf(email).inbox);
          clear();
          void apply(all, { action: 'move', folder: back ? 'inbox' : 'archive' });
        },
      },
      {
        keys: 'S',
        label: t.actions.star,
        run: () => {
          if (goes(MAIL_WEB_PATHS.starred)) return;
          const all = acted();
          const off = all.every((email) => email.data.flagged);
          void apply(all, { action: off ? 'unflag' : 'flag' });
        },
      },
      {
        keys: 'U',
        label: t.actions.markUnread,
        run: () => {
          const all = acted();
          const unread = all.some((email) => email.data.unread);
          void apply(all, { action: unread ? 'read' : 'unread' });
        },
      },
      {
        keys: 'V',
        label: t.actions.moveTo,
        run: () => {
          const all = acted();
          if (all.length > 0) dialogs.move(all, clear);
        },
      },
      {
        keys: 'Delete',
        label: t.actions.trash,
        run: () => {
          const all = acted();
          if (all.length === 0) return;
          if (all.every((email) => stateOf(email).trashed)) dialogs.deleteForever(all, clear);
          else {
            clear();
            void apply(all, { action: 'trash' });
          }
        },
      },
      { keys: 'J', label: t.common.next, run: () => step(1) },
      { keys: 'K', label: t.common.previous, run: () => step(-1) },
      { keys: 'Enter', label: t.common.open },
      { keys: 'X', label: t.common.select(t.shortcuts.group) },
      { keys: 'C', label: t.shortcuts.compose, run: () => composer.open({ kind: 'new' }) },
      {
        keys: 'G',
        label: t.shortcuts.go,
        run: () => {
          going.current = Date.now();
        },
      },
      { keys: 'I', label: t.places.inbox, run: () => void goes(MAIL_WEB_PATHS.inbox) },
    ],
    { group: t.shortcuts.group },
  );
}
