import type { MailFolderRole } from '@ismou-workspace/mail-contracts';
import { useCallback } from 'react';
import type { EmailEntity } from '../emails/use-emails';
import {
  type MailboxEntity,
  mailboxOf,
  useMailboxAbilities,
  useMailboxes,
} from '../mailboxes/use-mailboxes';
import { useMailFolders } from './use-folders';

/** Where an email stands: what may be done to it follows. */
export interface EmailState {
  mailbox: MailboxEntity | undefined;
  write: boolean;
  send: boolean;
  draft: boolean;
  sent: boolean;
  trashed: boolean;
  spam: boolean;
  archived: boolean;
  inbox: boolean;
  /** May be deleted for good: from the trash or the spam. */
  forever: boolean;
  /** Stays where it is: a draft, or what was sent. */
  fixed: boolean;
}

export function useEmailState() {
  const { mailboxes } = useMailboxes();
  const abilitiesOf = useMailboxAbilities();
  const foldersOf = useMailFolders(mailboxes);
  const stateOf = useCallback(
    (email: EmailEntity): EmailState => {
      const mailbox = mailboxOf(mailboxes, email);
      const folders = foldersOf(mailbox);
      const inRole = (role: MailFolderRole) =>
        folders.some((folder) => folder.role === role && email.data.folders.includes(folder.id));
      const { write, send } = abilitiesOf(mailbox);
      const draft = email.data.draft || inRole('drafts');
      const sent = inRole('sent');
      const trashed = inRole('trash');
      const spam = inRole('spam');
      return {
        mailbox,
        write,
        send,
        draft,
        sent,
        trashed,
        spam,
        archived: inRole('archive'),
        inbox: inRole('inbox'),
        forever: write && (trashed || spam) && mailbox?.data.capabilities.deleteForever === true,
        fixed: draft || sent,
      };
    },
    [mailboxes, foldersOf, abilitiesOf],
  );
  return { stateOf, foldersOf, mailboxes };
}
