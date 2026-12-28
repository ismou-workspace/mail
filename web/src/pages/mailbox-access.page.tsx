import { entityKey } from '@ismou-workspace/app-react';
import { useNavigate, useParams } from 'react-router';
import { MAIL_WEB_PATHS } from '../app.paths';
import { MailboxShare } from '../features/mailboxes/mailbox-share';
import { useMailboxAbilities, useMailboxes } from '../features/mailboxes/use-mailboxes';
import { MailPage } from './mail.page';

/** A mailbox's sharing, over the inbox: the address the core's settings lead to. */
export function MailboxAccessPage() {
  const { providerId = '', ownerId = '', mailboxId = '' } = useParams();
  const navigate = useNavigate();
  const { mailboxes } = useMailboxes();
  const abilitiesOf = useMailboxAbilities();
  const key = entityKey({ providerId, ownerId, id: mailboxId });
  const mailbox = mailboxes.find((one) => entityKey(one) === key);
  return (
    <>
      <MailPage />
      {mailbox && abilitiesOf(mailbox).share && (
        <MailboxShare
          mailbox={mailbox}
          onClose={() => navigate(MAIL_WEB_PATHS.inbox, { replace: true })}
        />
      )}
    </>
  );
}
