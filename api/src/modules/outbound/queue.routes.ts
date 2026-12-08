import type { Platform } from '@ismou-workspace/app-server';
import {
  MAIL_API_PATHS,
  MAIL_LIVE_TOPICS,
  type MailQueue,
} from '@ismou-workspace/mail-contracts/api';
import { Hono } from 'hono';
import type { MailChanges } from '../changes/mail-changes';
import type { OutboundService } from './outbound.service';

/** What waits to be delivered: administrators only. */
export function createQueueRoutes({
  outbound,
  changes,
  requireAdministrator,
}: {
  outbound: OutboundService;
  changes: MailChanges;
  requireAdministrator: Platform['requireAdministrator'];
}) {
  return new Hono()
    .get(MAIL_API_PATHS.queue, requireAdministrator, (context) => {
      context.header('Cache-Control', 'no-store');
      return context.json(outbound.list() satisfies MailQueue);
    })
    .post(MAIL_API_PATHS.queueItem, requireAdministrator, async (context) => {
      await outbound.retry(context.req.param('itemId'));
      changes.topic(MAIL_LIVE_TOPICS.administration, context.get('current').account.id);
      return context.body(null, 204);
    })
    .delete(MAIL_API_PATHS.queueItem, requireAdministrator, async (context) => {
      await outbound.cancel(context.req.param('itemId'));
      changes.topic(MAIL_LIVE_TOPICS.administration, context.get('current').account.id);
      return context.body(null, 204);
    });
}
