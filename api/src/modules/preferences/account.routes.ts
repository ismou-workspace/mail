import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  MAIL_API_PATHS,
  MAIL_LIVE_TOPICS,
  type MailCapabilities,
  type MailPreferences,
  MailPreferencesInputSchema,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import type { MailChanges } from '../changes/mail-changes';
import type { DomainService } from '../domains/domain.service';
import type { PreferencesService } from './preferences.service';

/** What the signed-in account may do here, and its preferences. */
export function createAccountRoutes({
  preferences,
  domains,
  hostingReady,
  accountDomains,
  changes,
  requirePermissions,
}: {
  preferences: PreferencesService;
  changes: MailChanges;
  domains: DomainService;
  hostingReady: () => boolean;
  /** Accounts may add domains of their own now. */
  accountDomains: () => boolean;
  requirePermissions: RequirePermissions;
}) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));

  return new Hono()
    .get(MAIL_API_PATHS.capabilities, readMail, (context) => {
      const { administrator, account } = context.get('current');
      // Its own address, as anyone's: others' are made in the administration.
      const open = domains.addressableBy(account.id);
      const ready = hostingReady();
      return context.json({
        administrator,
        hostingReady: ready,
        domains: open.map((domain) => ({ id: domain.id, name: domain.name })),
        ownDomains: administrator || accountDomains(),
      } satisfies MailCapabilities);
    })
    .get(MAIL_API_PATHS.preferences, readMail, (context) =>
      context.json(preferences.get(context.get('current').account.id) satisfies MailPreferences),
    )
    .put(
      MAIL_API_PATHS.preferences,
      readMail,
      validate('json', MailPreferencesInputSchema),
      (context) => {
        const accountId = context.get('current').account.id;
        const saved = preferences.update(accountId, context.req.valid('json'));
        changes.topic(MAIL_LIVE_TOPICS.preferences, accountId);
        return context.json(saved satisfies MailPreferences);
      },
    );
}
