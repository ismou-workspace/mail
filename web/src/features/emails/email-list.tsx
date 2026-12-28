import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import { Button, GroupTitle, List, type RowSelection } from '@ismou-workspace/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { useMessages } from '../../translations';
import { useContactsByAddress } from '../contacts/use-contacts-by-address';
import { type MailboxEntity, mailboxOf } from '../mailboxes/use-mailboxes';
import type { Place } from '../places/places';
import { dateGroupOf, groupEmails } from './email-groups';
import { EmailRow } from './email-row';
import { useMailDates } from './mail-dates';
import type { EmailEntity, EmailList as EmailListData } from './use-emails';

/** How many rows before the end the next page is asked for. */
const NEAR_END = 10;

/** The rows of the places where who an email is written to is what matters. */
export const isOutgoing = (place: Place) =>
  place.id === 'sent' || place.id === 'drafts' || place.id === 'scheduled';

export interface EmailRowsProps {
  place: Place;
  list: EmailListData;
  mailboxes: readonly MailboxEntity[];
  /** Every mailbox is listed: shared ones say their name. */
  all: boolean;
  /** `entityKey` of the email open. */
  current: string | undefined;
  selection?: RowSelection;
  onOpen: (email: EmailEntity) => void;
  onOpenFile: (email: EmailEntity, attachmentId: string) => void;
  wrap?: (email: EmailEntity, row: ReactNode) => ReactNode;
}

/** Fetches the next page when the marked row comes on screen. */
function useNearEnd(list: EmailListData) {
  const marked = useRef<HTMLLIElement>(null);
  const load = useRef(list.loadMore);
  load.current = list.loadMore;
  useEffect(() => {
    if (!list.hasMore || list.loadingMore || !marked.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) load.current();
    });
    observer.observe(marked.current);
    return () => observer.disconnect();
  }, [list.hasMore, list.loadingMore, list.emails.length]);
  return marked;
}

/** The emails of a list, by day; a search has no groups. */
export function EmailRows({
  place,
  list,
  mailboxes,
  all,
  current,
  selection,
  onOpen,
  onOpenFile,
  wrap,
}: EmailRowsProps) {
  const t = useMessages();
  const dates = useMailDates();
  const { preferences, account } = useAppSession();
  const contacts = useContactsByAddress();
  const nearEnd = useNearEnd(list);
  const now = new Date();
  const mark = list.emails[Math.max(0, list.emails.length - NEAR_END)];

  const groups =
    place.id === 'search'
      ? [{ id: '', title: '', emails: list.emails }]
      : place.id === 'scheduled'
        ? groupEmails(list.emails, (email) =>
            dates.dayName(email.data.sending?.at ?? email.data.date, now),
          ).map((group) => ({ ...group, title: group.id }))
        : groupEmails(list.emails, (email) => dateGroupOf(email.data.date, now)).map((group) => ({
            ...group,
            title: t.list[group.id],
          }));

  const rowOf = (email: EmailEntity) => {
    const mailbox = mailboxOf(mailboxes, email);
    const provider = list.providers?.find((one) => one.id === email.providerId);
    const key = entityKey(email);
    return (
      <EmailRow
        key={key}
        email={email}
        outgoing={isOutgoing(place) || (email.data.draft && !email.data.from)}
        shared={all && mailbox && mailbox.ownerId !== account.id ? mailbox.data.address : undefined}
        source={provider?.external ? provider.name : undefined}
        starHidden={place.id === 'starred'}
        compact={preferences.compactRows}
        current={key === current}
        contacts={contacts}
        selection={selection}
        onOpen={() => onOpen(email)}
        onOpenFile={(id) => onOpenFile(email, id)}
        {...(wrap && { wrap: (row: ReactNode) => wrap(email, row) })}
      />
    );
  };

  return (
    <div>
      {groups.map((group) => (
        <section key={group.id} aria-label={group.title || t.list.label}>
          {group.title && <GroupTitle>{group.title}</GroupTitle>}
          <List>
            {group.emails.flatMap((email) =>
              email === mark
                ? [<li key="near-end" ref={nearEnd} aria-hidden />, rowOf(email)]
                : [rowOf(email)],
            )}
          </List>
        </section>
      ))}
      {list.hasMore && (
        <Button
          variant="bare"
          busy={list.loadingMore}
          onClick={list.loadMore}
          className="mt-3 w-full"
        >
          {t.list.older}
        </Button>
      )}
    </div>
  );
}
