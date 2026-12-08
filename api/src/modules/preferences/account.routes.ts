import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  MAIL_API_PATHS,
  type MailCapabilities,
  type MailPreferences,
  MailPreferencesInputSchema,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import type { DomainService } from '../domains/domain.service';
import type { PreferencesService } from './preferences.service';

/** What the signed-in account may do here, and its preferences. */
export function createAccountRoutes({
  preferences,
  domains,
  hostingReady,
  accountDomains,
  requirePermissions,
}: {
  preferences: PreferencesService;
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
      (context) =>
        context.json(
          preferences.update(
            context.get('current').account.id,
            context.req.valid('json'),
          ) satisfies MailPreferences,
        ),
    );
}
