import { entityKey, entityTarget, updateEntity } from '@ismou-workspace/app-react';
import { EmailSchema } from '@ismou-workspace/mail-contracts';
import { Skeleton } from '@ismou-workspace/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef } from 'react';
import { EmailGone } from '../emails/list-states';
import { type EmailEntity, refreshMail, updateCachedEmails, useEmail } from '../emails/use-emails';
import { type MailboxEntity, mailboxOf, useMailboxAbilities } from '../mailboxes/use-mailboxes';
import { useMailLocation } from '../places/use-mail-location';
import { EmailReader } from './email-reader';

/** Marks an email read once it is really opened: by a press, a key or its address. */
function useReadOnOpening(email: EmailEntity | undefined, writable: boolean) {
  const queryClient = useQueryClient();
  const marked = useRef<string>(undefined);
  const key = email && entityKey(email);
  const unread = email?.data.unread;
  useEffect(() => {
    if (!email || !key || !writable || !unread || marked.current === key) return;
    marked.current = key;
    const read = (entity: EmailEntity) =>
      entityKey(entity) === key ? { ...entity, data: { ...entity.data, unread: false } } : entity;
    updateCachedEmails(queryClient, read);
    void updateEntity(entityTarget(email), { body: { unread: false } }, EmailSchema)
      .catch(() => {})
      .finally(() => refreshMail(queryClient));
  }, [key, writable, unread]);
  // Once left, opening it again marks it again.
  useEffect(() => {
    marked.current = undefined;
  }, [key]);
}

/**
 * The email the address names, or on a computer the list's first one, shown without marking it
 * read.
 */
export function ReadingPane({
  first,
  mailboxes,
  actions,
  reply,
  titleInPage,
}: {
  first: EmailEntity | undefined;
  mailboxes: readonly MailboxEntity[];
  actions?: (email: EmailEntity, mailbox: MailboxEntity | undefined) => ReactNode;
  reply?: (email: EmailEntity, mailbox: MailboxEntity | undefined) => ReactNode;
  /** The page's head carries the subject (a phone). */
  titleInPage?: boolean;
}) {
  const location = useMailLocation();
  const open = useEmail(location.email);
  const abilitiesOf = useMailboxAbilities();
  const email = location.email ? open.email : first;
  const mailbox = email && mailboxOf(mailboxes, email);
  useReadOnOpening(location.email ? open.email : undefined, abilitiesOf(mailbox).write);

  if (location.email && open.missing) return <EmailGone />;
  if (!email) return <Skeleton className="h-96 w-full rounded-box" />;
  return (
    <EmailReader
      key={entityKey(email)}
      email={email}
      mailbox={mailbox}
      actions={actions?.(email, mailbox)}
      reply={reply?.(email, mailbox)}
      titleInPage={titleInPage}
      onOpen={(one) =>
        location.open({ providerId: one.providerId, ownerId: one.ownerId, emailId: one.id })
      }
    />
  );
}
