import type { ActionHandler, HandledAction, Handlers } from '@ismou-workspace/app-server';
import {
  CALENDAR_INVITATION_ACTIONS,
  CALENDAR_INVITATION_OPERATIONS,
  CALENDAR_INVITATION_TYPE_ID,
  type CalendarInvitation,
  CalendarInvitationSchema,
  type InvitationMessage,
  InvitationMessageSchema,
  type SendOutcome,
} from '@ismou-workspace/calendar-contracts';
import { CORE_API_PATHS, fillPath } from '@ismou-workspace/contracts';
import { MailDraftInputSchema } from '@ismou-workspace/mail-contracts';
import { composeEmail } from '@ismou-workspace/mail-contracts/mime';
import { and, desc, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { MailDatabase } from '../../database/mail-database';
import { appSessions } from '../../database/schema';
import type { Dispatch } from '../emails/dispatch';
import type { EmailRepository } from '../emails/email.repository';
import { summarize } from '../emails/email-parsing';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import { sentInvitations } from './invitation.entity';

/*
 * Sends the invitations another app (Calendar) asks to email, from the owner's own mailbox.
 * What it says comes from that app; who it leaves from is decided here.
 */

/** A draft being sent waits this long for the scheduler, far past the sending itself. */
const HELD_MS = 24 * 60 * 60 * 1000;

const EntitySchema = z.object({ entity: z.object({ data: CalendarInvitationSchema }) });

export interface SendOptions {
  database: MailDatabase;
  mailboxes: MailboxService;
  emails: EmailRepository;
  dispatch: Dispatch;
  /** Whether a mailbox can send now. */
  usable: (mailbox: MailboxRow) => boolean;
  /** The core, called with a grant. */
  withToken: (accessToken: string, path: string) => Promise<Response>;
  now?: () => Date;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const outcome = (state: SendOutcome['state'], message: string | null = null): SendOutcome => ({
  state,
  message,
});

export function createInvitationSending({
  database,
  mailboxes,
  emails,
  dispatch,
  usable,
  withToken,
  now = () => new Date(),
}: SendOptions) {
  const running = new Map<string, Promise<SendOutcome>>();

  const keyOf = ({ entity }: HandledAction) =>
    and(
      eq(sentInvitations.ownerId, entity.ownerId),
      eq(sentInvitations.providerId, entity.providerId),
      eq(sentInvitations.invitationId, entity.id),
    );

  async function readFromCore<T>(
    { entity, grant }: HandledAction,
    schema: z.ZodType<T>,
    from?: string,
  ): Promise<T> {
    const params = {
      type: entity.type,
      providerId: entity.providerId,
      ownerId: entity.ownerId,
      entityId: entity.id,
    };
    const path = from
      ? `${fillPath(CORE_API_PATHS.entityOperation, {
          ...params,
          operation: CALENDAR_INVITATION_OPERATIONS.message,
        })}?from=${encodeURIComponent(from)}`
      : fillPath(CORE_API_PATHS.entity, params);
    const response = await withToken(grant.accessToken, path);
    if (!response.ok) {
      throw new HTTPException(response.status === 404 ? 404 : 502, {
        message: 'The invitation could not be read.',
      });
    }
    return schema.parse(await response.json());
  }

  /** The one owning `from`, else the account's address's, else the first: able to send. */
  function mailboxFor(ownerId: string, from: string | null): MailboxRow | undefined {
    const able = mailboxes.owned(ownerId).filter(usable);
    const owning = (address: string | undefined) =>
      address
        ? able.find((row) => mailboxes.sendingAddresses(row).includes(address.toLowerCase()))
        : undefined;
    const session = database
      .select({ email: appSessions.accountEmail })
      .from(appSessions)
      .where(eq(appSessions.accountId, ownerId))
      .orderBy(desc(appSessions.createdAt))
      .get();
    return owning(from ?? undefined) ?? owning(session?.email) ?? able[0];
  }

  /** Writes the email as a draft of the mailbox's and sends it at once. */
  async function leave(
    mailbox: MailboxRow,
    from: string,
    method: CalendarInvitation['method'],
    to: readonly string[],
    message: InvitationMessage,
  ): Promise<void> {
    const draft = MailDraftInputSchema.parse({
      from,
      to: to.map((address) => ({ address, name: null })),
      subject: message.subject,
      html: `<p>${escapeHtml(message.text).replace(/\r?\n/g, '<br>')}</p>`,
    });
    const composed = await composeEmail({
      draft,
      fromName: mailbox.name,
      messageIdHost: domainOf(from),
      keepBcc: true,
      date: now(),
      calendar: { method, content: message.ics },
    });
    const drafts = emails.folderByRole(mailbox.id, 'drafts');
    if (!drafts) throw new HTTPException(409, { message: 'This mailbox has no drafts folder.' });
    const row = await emails.insert({
      mailboxId: mailbox.id,
      folderId: drafts.id,
      raw: composed.raw,
      summary: await summarize(composed.raw),
      seen: true,
      draft: true,
    });
    const leaving = emails.update(row.id, {
      scheduledAt: new Date(now().getTime() + HELD_MS),
      scheduledBy: mailbox.ownerId,
    });
    try {
      await dispatch.send(mailbox, leaving ?? row, mailbox.ownerId);
    } catch (error) {
      // Nothing left: whoever asked tries again, or says it didn't.
      await emails.delete([row.id]);
      throw error;
    }
  }

  async function send(call: HandledAction): Promise<SendOutcome> {
    const { ownerId, providerId, id } = call.entity;
    if (database.select().from(sentInvitations).where(keyOf(call)).get()) return outcome('sent');
    const { data } = (await readFromCore(call, EntitySchema)).entity;
    const mailbox = mailboxFor(ownerId, data.from);
    if (!mailbox) return outcome('no-mailbox');
    const own = mailboxes.sendingAddresses(mailbox);
    const to = [...new Set(data.to.map((address) => address.toLowerCase()))].filter(
      (address) => !own.includes(address),
    );
    if (to.length > 0) {
      const asked = data.from?.toLowerCase();
      const from = asked && own.includes(asked) ? asked : mailbox.address;
      const message = await readFromCore(call, InvitationMessageSchema, from);
      try {
        await leave(mailbox, from, data.method, to, message);
      } catch (error) {
        // A limit (429) or a server that doesn't answer (502) passes: asked again later.
        if (error instanceof HTTPException && [400, 409].includes(error.status)) {
          return outcome('refused', error.message);
        }
        throw error;
      }
    }
    database
      .insert(sentInvitations)
      .values({ ownerId, providerId, invitationId: id, sentAt: now() })
      .onConflictDoNothing()
      .run();
    return outcome('sent');
  }

  const handler: ActionHandler = async (call) => {
    // Only the app the invitation is from asks: no other one has this one email it.
    if (call.entity.via || call.callerAppId !== call.entity.providerId) {
      throw new HTTPException(403, { message: 'Only the app that wrote it may send it.' });
    }
    const key = `${call.entity.ownerId}\n${call.entity.providerId}\n${call.entity.id}`;
    let sending = running.get(key);
    if (!sending) {
      sending = send(call).finally(() => running.delete(key));
      running.set(key, sending);
    }
    return Response.json(await sending);
  };

  return {
    handlers: {
      [CALENDAR_INVITATION_TYPE_ID]: { [CALENDAR_INVITATION_ACTIONS.send]: handler },
    } satisfies Handlers,
    /** A deleted account's. */
    forget(accountId: string): void {
      database.delete(sentInvitations).where(eq(sentInvitations.ownerId, accountId)).run();
    },
  };
}
