import type { CalendarInvitation } from '@ismou-workspace/calendar-contracts';
import { APP_PROTOCOL_PATHS, CORE_API_PATHS, fillPath } from '@ismou-workspace/contracts';
import { Hono } from 'hono';
import type { MailTest } from './mail-test-app';

/* The calendar side as the mail app sees it through the core: the invitations it sends. */

export const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n';

export function createCalendarSide() {
  const invitations = new Map<string, CalendarInvitation>();
  /** The `?from=` of each message asked for. */
  const asked: string[] = [];

  const routes = new Hono()
    .get(CORE_API_PATHS.entityOperation, (context) => {
      asked.push(context.req.query('from') ?? '');
      return context.json({ subject: 'Invitation: Planning', text: 'Planning <today>', ics: ICS });
    })
    .get(CORE_API_PATHS.entity, (context) => {
      const data = invitations.get(context.req.param('entityId'));
      return data ? context.json({ entity: { data } }) : context.body(null, 404);
    });

  return { routes, invitations, asked };
}

/** Runs `send` as the core calls it, on an invitation of `ownerId`'s calendar. */
export async function sendInvitation(
  test: MailTest,
  ownerId: string,
  id: string,
  { callerAppId = 'calendar', via = null as { type: string; id: string } | null } = {},
): Promise<Response> {
  const type = 'calendar.invitation';
  return test.app.request(fillPath(APP_PROTOCOL_PATHS.handledAction, { type, action: 'send' }), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await test.core.handlerToken({ subject: ownerId, callerAppId })}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      entity: { type, providerId: 'calendar', ownerId, id, via },
      kind: 'request',
      grant: { accessToken: 'grant', expiresAt: new Date(Date.now() + 60_000).toISOString() },
    }),
  });
}
