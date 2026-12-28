import { HTTPException } from 'hono/http-exception';
import { type ImapConnector, imapFailure } from '../imap/imap-pool';
import type { LinkSettings, MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import { smtpCheck } from '../outbound/smtp-client';
import type { Backends } from '../providers/backends';
import type { ServerSettingsService } from '../settings/server-settings.service';

export interface LinkServiceOptions {
  mailboxes: MailboxService;
  backends: Backends;
  settings: ServerSettingsService;
  connectImap: ImapConnector;
  smtpCheck?: typeof smtpCheck;
}

/** A change to a linked mailbox: its password kept when left out. */
export type LinkChange = Omit<LinkSettings, 'password'> & { password?: string };

export interface LinkTest {
  /** `messages`: how many emails its inbox holds, once signed in. */
  imap: { ok: boolean; message: string | null; messages: number };
  smtp: { ok: boolean; message: string | null };
}

/** A server didn't take the sign-in: which, and what it said. */
export class LinkRefused extends HTTPException {
  readonly result: LinkTest;

  constructor(result: LinkTest) {
    const message = [
      result.imap.ok ? null : `IMAP: ${result.imap.message}`,
      result.smtp.ok ? null : `SMTP: ${result.smtp.message}`,
    ]
      .filter(Boolean)
      .join(' ');
    super(422, { message });
    this.result = result;
  }
}

/**
 * The mailboxes accounts link over IMAP and SMTP: a sign-in tried on both servers, and a
 * mailbox linked or changed once both take it.
 */
export function createLinkService({
  mailboxes,
  backends,
  settings,
  connectImap,
  smtpCheck: checkSmtp = smtpCheck,
}: LinkServiceOptions) {
  async function test(input: LinkSettings): Promise<LinkTest> {
    const [imap, smtp] = await Promise.all([
      connectImap({
        endpoint: input.imap,
        username: input.username,
        password: input.password,
      }).then(
        async (client) => {
          const inbox = await client.status('INBOX', { messages: true }).catch(() => undefined);
          await client.logout().catch(() => client.close());
          return { ok: true, message: null, messages: (inbox || undefined)?.messages ?? 0 };
        },
        (error: unknown) => ({ ok: false, message: imapFailure(error), messages: 0 }),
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

  async function requireTested(input: LinkSettings): Promise<void> {
    const result = await test(input);
    if (!result.imap.ok || !result.smtp.ok) throw new LinkRefused(result);
  }

  return {
    test,

    async link(accountId: string, input: LinkSettings): Promise<MailboxRow> {
      const address = input.address.toLowerCase();
      if (mailboxes.owned(accountId).some((row) => row.address === address)) {
        throw new HTTPException(409, { message: 'This mailbox is already yours here.' });
      }
      await requireTested(input);
      return mailboxes.link(accountId, input);
    },

    async relink(row: MailboxRow, input: LinkChange): Promise<MailboxRow> {
      const password = input.password ?? mailboxes.passwordOf(row);
      if (!password) throw new HTTPException(400, { message: 'The password is needed again.' });
      await requireTested({ ...input, password });
      backends.forget(row.id);
      return mailboxes.relink(row, input);
    },
  };
}

export type LinkService = ReturnType<typeof createLinkService>;
