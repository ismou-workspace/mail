import { entityKey } from '@ismou-workspace/app-react';
import { ContextMenu, useDrag } from '@ismou-workspace/ui';
import type { ReactNode } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import { useEmailMenu } from './email-menu';
import { useEmailActions } from './use-email-actions';
import { SWIPE, useRowSwipe } from './use-row-swipe';

/** A pointer that hovers drags rows; a finger swipes them. */
export const hovers = () => window.matchMedia?.('(hover: hover)').matches ?? true;

/** What a row takes beside its opening: the right click, being dragged, being pulled. */
export function RowShell({
  email,
  choosing,
  children,
}: {
  email: EmailEntity;
  choosing: boolean;
  children: ReactNode;
}) {
  const t = useMessages();
  const { apply, stateOf } = useEmailActions();
  const menuOf = useEmailMenu();
  const state = stateOf(email);
  const mouse = hovers();
  const drag = useDrag(
    { id: entityKey(email), label: email.data.subject || t.list.noSubject },
    { disabled: !mouse || !state.write },
  );

  const off = choosing || !state.write;
  const archive = () => void apply([email], { action: 'move', folder: 'archive' });
  const trash = () => void apply([email], { action: 'trash' });
  const restore = () => void apply([email], { action: 'restore' });
  const sides = off
    ? {}
    : state.trashed
      ? { right: restore }
      : state.fixed
        ? { left: trash }
        : { left: trash, right: archive };
  const swipe = useRowSwipe(sides);
  const passed = Math.abs(swipe.offset) >= SWIPE;
  const word =
    swipe.offset < 0 ? t.places.trash : state.trashed ? t.actions.restore : t.actions.archive;

  const row = (
    <div
      data-email={entityKey(email)}
      className="relative touch-pan-y"
      ref={drag.ref}
      {...drag.props}
      {...swipe.props}
    >
      {passed && (
        <span
          aria-hidden
          className={`absolute inset-y-0 flex items-center px-4 font-medium ${
            swipe.offset < 0 ? 'right-0' : 'left-0'
          }`}
        >
          {word}
        </span>
      )}
      <div
        style={swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : undefined}
        className={drag.held ? 'opacity-40' : undefined}
      >
        {children}
      </div>
    </div>
  );
  // A finger's long press chooses the row: the menu is the right click's.
  return mouse ? <ContextMenu items={menuOf(email)}>{row}</ContextMenu> : row;
}
