import type { Platform } from '@ismou-workspace/app-server';
import {
  MAIL_API_PATHS,
  type MailDomain,
  MailDomainChangeSchema,
  MailDomainCreationSchema,
  type MailDomainList,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import type { DomainService } from './domain.service';

/** The platform's mail domains and their DNS records: administrators only. */
export function createDomainRoutes({
  domains,
  requireAdministrator,
}: {
  domains: DomainService;
  requireAdministrator: Platform['requireAdministrator'];
}) {
  return new Hono()
    .get(MAIL_API_PATHS.domains, requireAdministrator, (context) =>
      context.json({ domains: domains.list() } satisfies MailDomainList),
    )
    .post(
      MAIL_API_PATHS.domains,
      requireAdministrator,
      validate('json', MailDomainCreationSchema),
      async (context) => {
        const domain = await domains.create(
          context.req.valid('json'),
          context.get('current').account.id,
        );
        return context.json(domain satisfies MailDomain, 201);
      },
    )
    .get(MAIL_API_PATHS.domain, requireAdministrator, (context) =>
      context.json(domains.get(context.req.param('domainId')) satisfies MailDomain),
    )
    .patch(
      MAIL_API_PATHS.domain,
      requireAdministrator,
      validate('json', MailDomainChangeSchema),
      (context) =>
        context.json(
          domains.update(
            context.req.param('domainId'),
            context.req.valid('json'),
          ) satisfies MailDomain,
        ),
    )
    .delete(MAIL_API_PATHS.domain, requireAdministrator, (context) => {
      domains.delete(context.req.param('domainId'), context.get('current').account.id);
      return context.body(null, 204);
    })
    .post(MAIL_API_PATHS.domainCheck, requireAdministrator, async (context) =>
      context.json(
        (await domains.check(
          context.req.param('domainId'),
          context.get('current').account.id,
        )) satisfies MailDomain,
      ),
    )
    .post(MAIL_API_PATHS.domainRotateKey, requireAdministrator, async (context) =>
      context.json(
        (await domains.rotateKey(
          context.req.param('domainId'),
          context.get('current').account.id,
        )) satisfies MailDomain,
      ),
    );
}
