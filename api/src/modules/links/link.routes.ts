import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  MAIL_API_PATHS,
  type MailLink,
  type MailLinkDiscovery,
  MailLinkDiscoveryRequestSchema,
  MailLinkInputSchema,
  type MailLinkList,
  type MailLinkTest,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';
import type { DnsResolver } from '../dns/dns-resolver';
import { type ImapConnector, imapFailure } from '../imap/imap-pool';
import type { MailboxService } from '../mailboxes/mailbox.service';
import { smtpCheck } from '../outbound/smtp-client';
import type { Backends } from '../providers/backends';
import type { ServerSettingsService } from '../settings/server-settings.service';
import { discoverServers } from './link-discovery';

type LinkInput = z.output<typeof MailLinkInputSchema>;

export interface LinkRoutesOptions {
  mailboxes: MailboxService;
  backends: Backends;
  settings: ServerSettingsService;
  dns: DnsResolver;
  requirePermissions: RequirePermissions;
  connectImap: ImapConnector;
  smtpCheck?: typeof smtpCheck;
  fetch?: typeof globalThis.fetch;
}

/**
 * The account's mailboxes linked over IMAP and SMTP: guessing their servers, trying a sign-in,
 * linking (once both servers take it), changing and unlinking.
 */
export function createLinkRoutes({
  mailboxes,
  backends,
  settings,
  dns,
  requirePermissions,
  connectImap,
  smtpCheck: checkSmtp = smtpCheck,
  fetch,
}: LinkRoutesOptions) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));
  const writeMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'write'));

  async function test(input: LinkInput & { password: string }): Promise<MailLinkTest> {
    const [imap, smtp] = await Promise.all([
      connectImap({
        endpoint: input.imap,
        username: input.username,
        password: input.password,
      }).then(
        async (client) => {
          await client.logout().catch(() => client.close());
          return { ok: true, message: null };
        },
        (error: unknown) => ({ ok: false, message: imapFailure(error) }),
      ),
      checkSmtp({
        host: input.smtp.host,
        port: input.smtp.port,
        security: input.smtp.security,
        name: settings.hostname(),
        auth: { user: input.username, pass: input.password },
        requireTls: input.smtp.security !== 'none',
        timeoutMs: 15_000,
      }).then((message) => ({ ok: message === null, message })),
    ]);
    return { imap, smtp };
  }

  function ownLink(accountId: string, linkId: string) {
    const row = mailboxes.find(linkId);
    if (!row || row.ownerId !== accountId || row.source !== 'imap') {
      throw new HTTPException(404, { message: 'No such linked mailbox.' });
    }
    return row;
  }

  function requireTested(result: MailLinkTest) {
    const failure = [
      result.imap.ok ? null : `IMAP: ${result.imap.message}`,
      result.smtp.ok ? null : `SMTP: ${result.smtp.message}`,
    ]
      .filter(Boolean)
      .join(' ');
    if (failure) throw new HTTPException(422, { message: failure });
  }

  return new Hono()
    .get(MAIL_API_PATHS.links, readMail, (context) => {
      const links = mailboxes
        .owned(context.get('current').account.id)
        .filter((row) => row.source === 'imap')
        .map(mailboxes.linkView);
      return context.json({ links } satisfies MailLinkList);
    })
    .post(
      MAIL_API_PATHS.linkDiscovery,
      writeMail,
      validate('json', MailLinkDiscoveryRequestSchema),
      async (context) => {
        const discovery = await discoverServers(context.req.valid('json').address, { dns, fetch });
        return context.json(discovery satisfies MailLinkDiscovery);
      },
    )
    .post(
      MAIL_API_PATHS.linkTest,
      writeMail,
      validate('json', MailLinkInputSchema),
      async (context) => {
        const input = context.req.valid('json');
        if (!input.password)
          throw new HTTPException(400, { message: 'The password is needed to try.' });
        return context.json(
          (await test({ ...input, password: input.password })) satisfies MailLinkTest,
        );
      },
    )
    .post(
      MAIL_API_PATHS.links,
      writeMail,
      validate('json', MailLinkInputSchema),
      async (context) => {
        const input = context.req.valid('json');
        if (!input.password)
          throw new HTTPException(400, { message: 'The password is needed to link.' });
        const accountId = context.get('current').account.id;
        const address = input.address.toLowerCase();
        if (mailboxes.owned(accountId).some((row) => row.address === address)) {
          throw new HTTPException(409, { message: 'This mailbox is already yours here.' });
        }
        requireTested(await test({ ...input, password: input.password }));
        const row = mailboxes.link(accountId, { ...input, password: input.password });
        return context.json(mailboxes.linkView(row) satisfies MailLink, 201);
      },
    )
    .put(MAIL_API_PATHS.link, writeMail, validate('json', MailLinkInputSchema), async (context) => {
      const accountId = context.get('current').account.id;
      const row = ownLink(accountId, context.req.param('linkId'));
      const input = context.req.valid('json');
      const password = input.password ?? mailboxes.passwordOf(row);
      if (!password) throw new HTTPException(400, { message: 'The password is needed again.' });
      requireTested(await test({ ...input, password }));
      backends.forget(row.id);
      return context.json(mailboxes.linkView(mailboxes.relink(row, input)) satisfies MailLink);
    })
    .delete(MAIL_API_PATHS.link, writeMail, async (context) => {
      const accountId = context.get('current').account.id;
      const row = ownLink(accountId, context.req.param('linkId'));
      backends.forget(row.id);
      await mailboxes.delete(row.id, accountId);
      return context.body(null, 204);
    });
}
