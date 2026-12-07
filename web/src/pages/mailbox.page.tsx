import { entityKey } from '@ismou-workspace/app-react';
import { Navigate, useParams } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../app.paths';

/** A mailbox as other apps link to it: its inbox, in the list. */
export function MailboxPage() {
  const { providerId = '', ownerId = '', mailboxId = '' } = useParams();
  const query = new URLSearchParams({
    [MAIL_WEB_PARAMS.mailbox]: entityKey({ providerId, ownerId, id: mailboxId }),
  });
  return <Navigate replace to={`${MAIL_WEB_PATHS.home}?${query}`} />;
}
