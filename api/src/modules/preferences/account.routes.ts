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
  requirePermissions,
}: {
  preferences: PreferencesService;
  domains: DomainService;
  hostingReady: () => boolean;
  requirePermissions: RequirePermissions;
}) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));

  return new Hono()
    .get(MAIL_API_PATHS.capabilities, readMail, (context) => {
      const { administrator } = context.get('current');
      const open = administrator ? domains.verified() : domains.openToEveryone();
      return context.json({
        administrator,
        hostingReady: hostingReady(),
        domains: open.map((domain) => ({ id: domain.id, name: domain.name })),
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
