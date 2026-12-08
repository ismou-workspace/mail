import type { Platform } from '@ismou-workspace/app-server';
import {
  MAIL_API_PATHS,
  type MailHostedMailbox,
  MailHostedMailboxChangeSchema,
  MailHostedMailboxCreationSchema,
  type MailHostedMailboxList,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DomainService } from '../domains/domain.service';
import type { MailboxService } from './mailbox.service';

/** The mailboxes the server hosts, for any account: administrators only. */
export function createHostedMailboxRoutes({
  mailboxes,
  domains,
  forget,
  requireAdministrator,
}: {
  mailboxes: MailboxService;
  domains: DomainService;
  /** Lets go of what a deleted mailbox held. */
  forget: (mailboxId: string) => void;
  requireAdministrator: Platform['requireAdministrator'];
}) {
  function hostedMailbox(id: string) {
    const row = mailboxes.find(id);
    if (row?.source !== 'hosted') throw new HTTPException(404, { message: 'No such mailbox.' });
    return row;
  }

  return new Hono()
    .get(MAIL_API_PATHS.hostedMailboxes, requireAdministrator, (context) =>
      context.json({
        mailboxes: mailboxes.hosted().map(mailboxes.hostedView),
      } satisfies MailHostedMailboxList),
    )
    .post(
      MAIL_API_PATHS.hostedMailboxes,
      requireAdministrator,
      validate('json', MailHostedMailboxCreationSchema),
      (context) => {
        const row = mailboxes.createHosted(
          context.req.valid('json'),
          context.get('current').account.id,
        );
        return context.json(mailboxes.hostedView(row) satisfies MailHostedMailbox, 201);
      },
    )
    .patch(
      MAIL_API_PATHS.hostedMailbox,
      requireAdministrator,
      validate('json', MailHostedMailboxChangeSchema),
      (context) => {
        const row = hostedMailbox(context.req.param('mailboxId'));
        return context.json(
          mailboxes.hostedView(
            mailboxes.updateHosted(row.id, context.req.valid('json')),
          ) satisfies MailHostedMailbox,
        );
      },
    )
    .delete(MAIL_API_PATHS.hostedMailbox, requireAdministrator, async (context) => {
      const row = hostedMailbox(context.req.param('mailboxId'));
      const domain = row.domainId ? domains.find(row.domainId) : undefined;
      if (domain?.postmasterMailboxId === row.id)
        domains.update(domain.id, { postmasterMailboxId: null });
      forget(row.id);
      await mailboxes.delete(row.id, context.get('current').account.id);
      return context.body(null, 204);
    });
}
