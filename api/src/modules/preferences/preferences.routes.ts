import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  MAIL_API_PATHS,
  MAIL_LIVE_TOPICS,
  type MailPreferences,
  MailPreferencesChangeSchema,
} from '@ismou-workspace/mail-contracts/api';
import { validate } from '@ismou-workspace/server-kit';
import { Hono } from 'hono';
import type { MailChanges } from '../changes/mail-changes';
import type { PreferencesService } from './preferences.service';

/** What the reader needs of the account's preferences, and changes itself. */
export function createPreferencesRoutes({
  preferences,
  changes,
  requirePermissions,
}: {
  preferences: PreferencesService;
  changes: MailChanges;
  requirePermissions: RequirePermissions;
}) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));

  return new Hono()
    .get(MAIL_API_PATHS.preferences, readMail, (context) =>
      context.json(preferences.get(context.get('current').account.id) satisfies MailPreferences),
    )
    .patch(
      MAIL_API_PATHS.preferences,
      readMail,
      validate('json', MailPreferencesChangeSchema),
      (context) => {
        const accountId = context.get('current').account.id;
        const saved = preferences.change(accountId, context.req.valid('json'));
        changes.topic(MAIL_LIVE_TOPICS.preferences, accountId);
        return context.json(saved satisfies MailPreferences);
      },
    );
}
