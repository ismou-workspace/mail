import { IconButton, Menu } from '@ismou-workspace/ui';
import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  CheckIcon,
  DotsThreeIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { useMessages } from '../../translations';
import { useEmailMenu } from '../actions/email-menu';
import { useEmailActions } from '../actions/use-email-actions';
import type { EmailEntity } from '../emails/use-emails';

/** The buttons of an email's head. */
export function ReaderActions({ email }: { email: EmailEntity }) {
  const t = useMessages();
  const { apply, stateOf } = useEmailActions();
  const menuOf = useEmailMenu();
  const state = stateOf(email);
  const filed = state.write && !state.draft && !state.trashed && !state.spam;

  return (
    <div className="flex items-center gap-1">
      {filed && !state.sent && (
        <>
          <IconButton
            icon={StarIcon}
            {...(email.data.flagged && { weight: 'fill' as const })}
            label={email.data.flagged ? t.actions.unstar : t.actions.star}
            onClick={() => void apply([email], { action: email.data.flagged ? 'unflag' : 'flag' })}
          />
          <IconButton
            icon={state.inbox ? ArchiveIcon : TrayIcon}
            label={state.inbox ? t.actions.archive : t.actions.toInbox}
            onClick={() =>
              void apply([email], { action: 'move', folder: state.inbox ? 'archive' : 'inbox' })
            }
          />
        </>
      )}
      {state.write && state.trashed && (
        <IconButton
          icon={ArrowCounterClockwiseIcon}
          label={t.actions.restore}
          onClick={() => void apply([email], { action: 'restore' })}
        />
      )}
      {state.write && state.spam && (
        <IconButton
          icon={CheckIcon}
          label={t.actions.notSpam}
          onClick={() => void apply([email], { action: 'move', folder: 'inbox' })}
        />
      )}
      {state.write && !state.trashed && (
        <IconButton
          icon={TrashIcon}
          label={t.actions.trash}
          onClick={() => void apply([email], { action: 'trash' })}
        />
      )}
      <Menu
        align="end"
        items={menuOf(email)}
        trigger={<IconButton icon={DotsThreeIcon} weight="bold" label={t.common.moreActions} />}
      />
    </div>
  );
}
