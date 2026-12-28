import { entityKey, listEntities } from '@ismou-workspace/app-react';
import { EMAIL_LIST_PARAMS, EMAIL_TYPE_ID, EmailSchema } from '@ismou-workspace/mail-contracts';
import { List, More, Row } from '@ismou-workspace/ui';
import { useQuery } from '@tanstack/react-query';
import { useMessages } from '../../translations';
import { displayName } from '../compose/recipients';
import { useMailDates } from '../emails/mail-dates';
import { type EmailEntity, emailQueryKeys } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

/** The other emails of the conversation, oldest first; a mailbox without threads has none. */
export function Conversation({
  email,
  mailbox,
  onOpen,
}: {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
  onOpen: (email: EmailEntity) => void;
}) {
  const t = useMessages();
  const dates = useMailDates();
  const thread = mailbox?.data.capabilities.threads ? email.data.threadId : null;
  const { data } = useQuery({
    queryKey: emailQueryKeys.thread(mailbox ? entityKey(mailbox) : '', thread ?? ''),
    queryFn: ({ signal }) =>
      listEntities(
        EMAIL_TYPE_ID,
        EmailSchema,
        {
          filter: { only: [email.providerId] },
          params: {
            [EMAIL_LIST_PARAMS.mailbox]: email.data.mailboxId,
            [EMAIL_LIST_PARAMS.thread]: thread as string,
          },
        },
        signal,
      ),
    enabled: thread !== null,
  });
  const others = (data?.entities ?? [])
    .filter((one) => one.id !== email.id)
    .sort((a, b) => Date.parse(a.data.date) - Date.parse(b.data.date));
  if (others.length === 0) return null;
  return (
    <More label={t.reader.conversation(others.length)}>
      <List>
        {others.map((one) => (
          <Row
            key={one.id}
            title={displayName(one.data.from) || t.list.unknownSender}
            detail={one.data.snippet}
            end={dates.short(one.data.date)}
            onOpen={() => onOpen(one)}
          />
        ))}
      </List>
    </More>
  );
}
