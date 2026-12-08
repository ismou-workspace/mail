import { cn, Panel } from '@ismou-workspace/ui';
import { Outlet } from 'react-router';
import { EmailListPanel } from '../features/emails/email-list-panel';
import { useMailLocation } from '../features/emails/use-mail-location';

/**
 * The emails in one panel, full width; once one is open the reader shows it in a second panel
 * on the right and the list narrows. Small screens show one panel at a time.
 */
export function MailPage() {
  const location = useMailLocation();
  const split = location.open !== undefined;

  return (
    <>
      <Panel className={cn('flex-1', split && 'hidden md:block')}>
        <EmailListPanel compact={split} />
      </Panel>
      {split && (
        <Panel appear className="flex-1">
          <Outlet />
        </Panel>
      )}
    </>
  );
}
