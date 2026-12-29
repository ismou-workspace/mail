import { useAppSession, useDirectoryAccounts } from '@ismou-workspace/app-react';
import type { MailAddress } from '@ismou-workspace/mail-contracts';
import { useLocale } from '@ismou-workspace/translations/react';
import { Reader } from '@ismou-workspace/ui';
import { type ReactNode, useState } from 'react';
import { useMessages } from '../../translations';
import { displayName, sameAddress } from '../compose/recipients';
import { useMailDates } from '../emails/mail-dates';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { useChangePreferences, useMailPreferences } from '../preferences/use-mail-preferences';
import { Attachments } from './attachments';
import { Conversation } from './conversation';
import { EmailBody, usePreparedBody } from './email-body';
import { InvitationCard } from './invitation-card';
import { isDoubtful, useReaderNotices } from './reader-notices';
import { matchesRule, SenderMenu } from './sender-menu';
import { Unsubscribe } from './unsubscribe';

/** How many recipients the line under the sender names. */
const NAMED = 3;

/** The addresses a mailbox sends from: its own and its aliases. */
function addressesOf(mailbox: MailboxEntity | undefined): string[] {
  return mailbox
    ? [mailbox.data.address, ...mailbox.data.aliases.map((alias) => alias.address)]
    : [];
}

/** Who an email was written to, as its head says it: "you and Grace", "… and 4 others". */
function useRecipients(email: EmailEntity, mailbox: MailboxEntity | undefined) {
  const t = useMessages();
  const locale = useLocale();
  const own = addressesOf(mailbox);
  const name = (one: MailAddress) =>
    own.some((address) => sameAddress(address, one.address)) ? t.reader.you : displayName(one);
  const list = (all: readonly MailAddress[]) => {
    const named = all.slice(0, NAMED).map(name);
    if (all.length > NAMED) named.push(t.reader.others(all.length - NAMED));
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(named);
  };
  const { to, cc } = email.data;
  return {
    to: to.length > 0 ? list(to) : undefined,
    cc: cc.length > 0 ? list(cc) : undefined,
    more: to.length > NAMED || cc.length > NAMED,
  };
}

export interface EmailReaderProps {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
  /** The buttons of the head. */
  actions?: ReactNode;
  /** Under the body: the reply in place. */
  reply?: ReactNode;
  onOpen: (email: EmailEntity) => void;
  /** The page's head carries the subject: the reader does not repeat it on a phone. */
  titleInPage?: boolean;
}

/** One email: who and when, what to know, its files, its text. */
export function EmailReader({
  email,
  mailbox,
  actions,
  reply,
  onOpen,
  titleInPage,
}: EmailReaderProps) {
  const t = useMessages();
  const locale = useLocale();
  const dates = useMailDates();
  const { account } = useAppSession();
  const preferences = useMailPreferences();
  const change = useChangePreferences();
  const [shownImages, setShownImages] = useState(false);
  const [details, setDetails] = useState(false);
  const { data } = email;
  const doubtful = isDoubtful(email);
  const sender = data.from?.address.toLowerCase() ?? '';
  // Written from one of the mailbox's own addresses: the head says to whom, not from whom.
  const sentFrom =
    sender !== '' && addressesOf(mailbox).some((address) => sameAddress(address, sender));
  const own = data.draft || data.sending !== null || sentFrom;
  // A mailbox of another provider says where it comes from.
  const external = mailbox !== undefined && mailbox.data.source !== 'hosted';
  const images =
    shownImages ||
    preferences.remoteImages === 'always' ||
    matchesRule(preferences.imageSenders, sender);
  const body = usePreparedBody(email, { images: images && !doubtful, askLinks: doubtful });
  const notices = useReaderNotices({
    email,
    mailbox,
    hidden: !images && (body.prepared?.blocked ?? 0) > 0,
    onShowImages: () => setShownImages(true),
    onAlwaysImages: () => void change({ imageSenders: { add: sender } }),
  });
  const recipients = useRecipients(email, mailbox);
  const sentBy = useDirectoryAccounts(
    data.sentBy && data.sentBy !== account.id ? [data.sentBy] : [],
  ).get(data.sentBy ?? '');
  const person = (own ? (data.to[0] ?? data.from) : data.from) ?? { address: '', name: null };
  const name = displayName(person) || t.list.unknownSender;

  return (
    <Reader
      title={data.subject || t.list.noSubject}
      titleInPage={titleInPage}
      notices={notices.length > 0 ? notices : undefined}
      head={
        <>
          <SenderMenu
            email={email}
            mailbox={mailbox}
            person={person}
            own={own}
            label={name}
            details={details}
            onDetails={setDetails}
          >
            {dates.capital(dates.head(data.date))}
            {!own && recipients.to && `, ${t.reader.toLine(recipients.to)}`}
            {recipients.cc && `, ${t.reader.ccLine(recipients.cc)}`}
            {external && mailbox && `, ${t.reader.via(mailbox.data.address)}`}
          </SenderMenu>
          {actions}
        </>
      }
    >
      {recipients.more && (
        <button
          type="button"
          className="justify-self-start underline"
          onClick={() => setDetails(true)}
        >
          {t.reader.everyone}
        </button>
      )}
      {sentBy && <p className="text-grey">{t.reader.sentBy(sentBy.name)}</p>}
      <InvitationCard email={email} mailbox={mailbox} />
      <EmailBody body={body} />
      <Attachments email={email} locale={locale} />
      <Unsubscribe email={email} />
      <Conversation email={email} mailbox={mailbox} onOpen={onOpen} />
      {reply}
    </Reader>
  );
}
