import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  MAIL_API_PATHS,
  type MailDomain,
  MailDomainChangeSchema,
  MailDomainCreationSchema,
  type MailDomainList,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DomainActor, DomainService } from './domain.service';

/** A check asked by hand (or by a page watching its records) runs at most this often. */
const MANUAL_CHECK_INTERVAL_MS = 5000;

/**
 * The mail domains and their DNS records: each account its own (when administrators allow
 * accounts to add some), administrators every one, the platform's among them.
 */
export function createDomainRoutes({
  domains,
  accountDomains,
  requirePermissions,
}: {
  domains: DomainService;
  /** Whether accounts may add domains of their own now (and hosting works). */
  accountDomains: () => boolean;
  requirePermissions: RequirePermissions;
}) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));
  const actorOf = (context: Context): DomainActor => {
    const current = context.get('current') as {
      account: { id: string };
      administrator: boolean;
    };
    return { id: current.account.id, administrator: current.administrator };
  };

  return new Hono()
    .get(MAIL_API_PATHS.domains, readMail, (context) =>
      context.json({ domains: domains.list(actorOf(context)) } satisfies MailDomainList),
    )
    .post(
      MAIL_API_PATHS.domains,
      readMail,
      validate('json', MailDomainCreationSchema),
      async (context) => {
        const actor = actorOf(context);
        const input = context.req.valid('json');
        if (input.platform && !actor.administrator) {
          throw new HTTPException(403, {
            message: "Only administrators add the platform's domains.",
          });
        }
        if (!input.platform && !actor.administrator && !accountDomains()) {
          throw new HTTPException(403, {
            message: 'Administrators keep domains to themselves here.',
          });
        }
        const domain = await domains.create(input, actor.id);
        return context.json(domain satisfies MailDomain, 201);
      },
    )
    .get(MAIL_API_PATHS.domain, readMail, (context) =>
      context.json(
        domains.get(context.req.param('domainId'), actorOf(context)) satisfies MailDomain,
      ),
    )
    .patch(MAIL_API_PATHS.domain, readMail, validate('json', MailDomainChangeSchema), (context) => {
      const actor = actorOf(context);
      const row = domains.reachable(context.req.param('domainId'), actor);
      const change = context.req.valid('json');
      // Who makes addresses on an account's own domain: its owner, always.
      if (change.addressPolicy && (row.ownerId !== null || !actor.administrator)) {
        throw new HTTPException(403, {
          message: "Only the platform's domains open their addresses to everyone.",
        });
      }
      return context.json(domains.update(row.id, change, actor.id) satisfies MailDomain);
    })
    .delete(MAIL_API_PATHS.domain, readMail, (context) => {
      const actor = actorOf(context);
      const row = domains.reachable(context.req.param('domainId'), actor);
      domains.delete(row.id, actor.id);
      return context.body(null, 204);
    })
    .post(MAIL_API_PATHS.domainCheck, readMail, async (context) => {
      const actor = actorOf(context);
      const row = domains.reachable(context.req.param('domainId'), actor);
      return context.json(
        (await domains.check(row.id, actor.id, MANUAL_CHECK_INTERVAL_MS)) satisfies MailDomain,
      );
    })
    .post(MAIL_API_PATHS.domainRotateKey, readMail, async (context) => {
      const actor = actorOf(context);
      const row = domains.reachable(context.req.param('domainId'), actor);
      return context.json((await domains.rotateKey(row.id, actor.id)) satisfies MailDomain);
    });
}
