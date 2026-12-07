import { entityKey } from '@ismou-workspace/app-react';
import type { Entity } from '@ismou-workspace/contracts';
import { generatePath, useMatch, useNavigate, useSearchParams } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../../app.paths';
import type { MessageRef } from './use-messages';

const INBOX = 'inbox';

/**
 * Where the mail screen stands, all of it in the address: the mailbox and folder listed (or a
 * search), and the message open beside the list.
 */
export function useMailLocation() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const match = useMatch(MAIL_WEB_PATHS.message);

  const mailboxKey = params.get(MAIL_WEB_PARAMS.mailbox);
  const folder = params.get(MAIL_WEB_PARAMS.folder) || INBOX;
  const search = params.get(MAIL_WEB_PARAMS.search) ?? '';
  const open: MessageRef | undefined = match
    ? {
        providerId: match.params.providerId ?? '',
        ownerId: match.params.ownerId ?? '',
        messageId: match.params.messageId ?? '',
      }
    : undefined;

  const query = (mailbox: string | null, listed: string, searched: string) => {
    const next = new URLSearchParams();
    if (mailbox) next.set(MAIL_WEB_PARAMS.mailbox, mailbox);
    if (listed !== INBOX) next.set(MAIL_WEB_PARAMS.folder, listed);
    if (searched) next.set(MAIL_WEB_PARAMS.search, searched);
    const text = next.toString();
    return text ? `?${text}` : '';
  };
  const current = query(mailboxKey, folder, search);

  /** A folder of a mailbox (every inbox, given no mailbox): the search and the reader close. */
  const folderTo = (
    mailbox: Pick<Entity, 'providerId' | 'ownerId' | 'id'> | undefined,
    listed: string = INBOX,
  ) => `${MAIL_WEB_PATHS.home}${query(mailbox ? entityKey(mailbox) : null, listed, '')}`;

  /** A message open beside the list as it stands. */
  const messageTo = (message: Pick<Entity, 'providerId' | 'ownerId' | 'id'>) =>
    `${generatePath(MAIL_WEB_PATHS.message, {
      providerId: message.providerId,
      ownerId: message.ownerId,
      messageId: message.id,
    })}${current}`;

  return {
    mailboxKey,
    folder,
    search,
    open,
    folderTo,
    messageTo,
    closeMessage: () => navigate(`${MAIL_WEB_PATHS.home}${current}`),
    setSearch: (searched: string) =>
      navigate(`${MAIL_WEB_PATHS.home}${query(mailboxKey, folder, searched.trim())}`),
  };
}
