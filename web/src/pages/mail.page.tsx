import { cn, Fab, Panel } from '@ismou-workspace/ui';
import { PencilSimpleIcon } from '@phosphor-icons/react';
import { Outlet } from 'react-router';
import { emptyCompose } from '../features/composer/compose';
import { useComposer } from '../features/composer/composer-provider';
import { mailboxOfKey, useMailboxes } from '../features/mailboxes/use-mailboxes';
import { MessageListPanel } from '../features/messages/message-list-panel';
import { useMailLocation } from '../features/messages/use-mail-location';
import { useMessages } from '../translations';

/**
 * The messages in one panel, full width; once one is open the reader shows it in a second panel
 * on the right and the list narrows. Small screens show one panel at a time.
 */
export function MailPage() {
  const t = useMessages();
  const location = useMailLocation();
  const composer = useComposer();
  const mailboxes = useMailboxes();
  const split = location.open !== undefined;
  const mailbox = mailboxOfKey(mailboxes.data?.entities, location.mailboxKey);

  return (
    <>
      <Panel className={cn('flex-1', split && 'hidden md:block')}>
        <MessageListPanel compact={split} />
        {(mailboxes.data?.entities.length ?? 0) > 0 && (
          <Fab
            label={t.composer.newMessage}
            icon={<PencilSimpleIcon />}
            extended
            onClick={() => composer.compose(emptyCompose(mailbox))}
          />
        )}
      </Panel>
      {split && (
        <Panel appear className="flex-1">
          <Outlet />
        </Panel>
      )}
    </>
  );
}
