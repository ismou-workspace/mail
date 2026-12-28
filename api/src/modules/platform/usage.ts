import type { UsageAnswer } from '@ismou-workspace/contracts';
import type { EmailRepository } from '../emails/email.repository';
import type { MailboxService } from '../mailboxes/mailbox.service';

/**
 * What an account's emails take here: a linked mailbox's stay on its server, so only its drafts
 * and what the app keeps of its trash count.
 */
export function createUsage({
  mailboxes,
  emails,
}: {
  mailboxes: MailboxService;
  emails: EmailRepository;
}) {
  return async (accountId: string): Promise<UsageAnswer> =>
    emails.sizes(mailboxes.owned(accountId).map((row) => row.id));
}
