import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import { MAIL_API_PATHS, type MailLimits } from '@ismou-workspace/mail-contracts/api';
import { Hono } from 'hono';
import type { ServerSettingsService } from './server-settings.service';

/** What the composer needs of the server's settings. */
export function createLimitsRoutes({
  settings,
  requirePermissions,
}: {
  settings: ServerSettingsService;
  requirePermissions: RequirePermissions;
}) {
  return new Hono().get(
    MAIL_API_PATHS.limits,
    requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read')),
    (context) => context.json({ maxEmailBytes: settings.get().maxEmailBytes } satisfies MailLimits),
  );
}
