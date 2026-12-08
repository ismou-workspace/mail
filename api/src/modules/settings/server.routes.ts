import type { Platform } from '@ismou-workspace/app-server';
import {
  MAIL_API_PATHS,
  MAIL_LIVE_TOPICS,
  type MailServerChecks,
  type MailServerSettings,
  MailServerSettingsInputSchema,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import type { MailChanges } from '../changes/mail-changes';
import type { DnsResolver } from '../dns/dns-resolver';
import { smtpCheck } from '../outbound/smtp-client';
import { canConnect, checkServer, smtpGreeting } from './server-checks';
import type { ServerSettingsService } from './server-settings.service';

export interface ServerRoutesOptions {
  settings: ServerSettingsService;
  dns: DnsResolver;
  listener: () => { listening: boolean; error: string | null };
  changes: MailChanges;
  requireAdministrator: Platform['requireAdministrator'];
  canConnect?: typeof canConnect;
  smtpGreeting?: typeof smtpGreeting;
  smtpCheck?: typeof smtpCheck;
}

/** The mail server's settings and checks: administrators only. */
export function createServerRoutes({
  settings,
  dns,
  listener,
  changes,
  requireAdministrator,
  canConnect: connectTo = canConnect,
  smtpGreeting: greetingOf = smtpGreeting,
  smtpCheck: checkSmtp = smtpCheck,
}: ServerRoutesOptions) {
  return new Hono()
    .get(MAIL_API_PATHS.server, requireAdministrator, (context) => {
      context.header('Cache-Control', 'no-store');
      return context.json(settings.view(listener()) satisfies MailServerSettings);
    })
    .put(
      MAIL_API_PATHS.server,
      requireAdministrator,
      validate('json', MailServerSettingsInputSchema),
      async (context) => {
        await settings.update(context.req.valid('json'));
        // What accounts may do here changed with it (their capabilities, under `domains`).
        const accountId = context.get('current').account.id;
        changes.topic(MAIL_LIVE_TOPICS.administration, accountId);
        changes.topic(MAIL_LIVE_TOPICS.domains, accountId);
        // The listener restarts on the change: let it settle before saying how it went.
        await new Promise((resolve) => setTimeout(resolve, 50));
        return context.json(settings.view(listener()) satisfies MailServerSettings);
      },
    )
    .post(MAIL_API_PATHS.serverChecks, requireAdministrator, async (context) => {
      const checks = await checkServer(settings.get(), {
        dns,
        listener: listener(),
        canConnect: connectTo,
        smtpGreeting: greetingOf,
        smtpCheck: checkSmtp,
      });
      return context.json(checks satisfies MailServerChecks);
    });
}
