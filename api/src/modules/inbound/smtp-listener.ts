import type { Logger } from '@ismou-workspace/server-kit';
import { SMTPServer, type SMTPServerSession } from 'smtp-server';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import { SMTP_BANNER } from '../settings/server-checks';
import type { ServerSettings, ServerSettingsService } from '../settings/server-settings.service';
import type { InboundService, Refusal } from './inbound.service';

/** Connections an address may open a minute: a flood is refused, a server is not. */
const CONNECTIONS_PER_MINUTE = 60;

const refusal = ({ code, message }: Refusal) =>
  Object.assign(new Error(message), { responseCode: code });
const isRefusal = (value: MailboxRow | Refusal): value is Refusal => 'code' in value;

export interface SmtpListenerState {
  listening: boolean;
  error: string | null;
  port: number | null;
}

export interface SmtpListenerOptions {
  settings: ServerSettingsService;
  inbound: InboundService;
  logger?: Logger;
  /** Listens on this port rather than the settings' (tests: 0, any free port). */
  port?: number;
  host?: string;
}

/**
 * The server other servers deliver to (port 25, mapped by the host to the settings' port):
 * STARTTLS with the server's certificate, no AUTH (people send through the app), recipients
 * checked as they come, messages checked and filed as a whole. Restarts when its settings change.
 */
export function createSmtpListener({ settings, inbound, logger, port, host }: SmtpListenerOptions) {
  let server: SMTPServer | undefined;
  let state: SmtpListenerState = { listening: false, error: null, port: null };
  let signature = '';
  const connections = new Map<string, number>();
  const counter = setInterval(() => connections.clear(), 60_000);
  counter.unref();
  const recipientsOf = new WeakMap<SMTPServerSession, MailboxRow[]>();

  const signatureOf = (current: ServerSettings) =>
    JSON.stringify([
      current.smtpPort,
      current.hostname,
      current.maxMessageBytes,
      current.certificate.certificate,
    ]);

  function build(current: ServerSettings): SMTPServer {
    return new SMTPServer({
      name: settings.hostname(),
      banner: SMTP_BANNER,
      size: current.maxMessageBytes,
      disabledCommands: ['AUTH'],
      authOptional: true,
      key: current.certificate.key,
      cert: current.certificate.certificate,
      logger: false,
      maxClients: 200,
      socketTimeout: 60_000,
      closeTimeout: 10_000,
      hideDSN: true,
      onConnect(session, callback) {
        const count = (connections.get(session.remoteAddress) ?? 0) + 1;
        connections.set(session.remoteAddress, count);
        if (count > CONNECTIONS_PER_MINUTE) {
          callback(refusal({ code: 421, message: '4.7.0 Too many connections: try again later.' }));
          return;
        }
        inbound.checkConnection(session.remoteAddress).then(
          (refused) => callback(refused ? refusal(refused) : undefined),
          () => callback(),
        );
      },
      onMailFrom(address, session, callback) {
        recipientsOf.set(session, []);
        const size = Number(
          address.args && typeof address.args.SIZE === 'string' ? address.args.SIZE : 0,
        );
        if (size > settings.get().maxMessageBytes) {
          callback(refusal({ code: 552, message: '5.3.4 The message is too large.' }));
          return;
        }
        callback();
      },
      onRcptTo(address, session, callback) {
        const recipients = recipientsOf.get(session) ?? [];
        const size = Number(
          session.envelope.mailFrom &&
            typeof session.envelope.mailFrom.args === 'object' &&
            session.envelope.mailFrom.args
            ? (session.envelope.mailFrom.args.SIZE ?? 0)
            : 0,
        );
        const found = inbound.recipient(
          address.address,
          recipients.length,
          Number.isFinite(size) ? size : 0,
        );
        if (isRefusal(found)) {
          callback(refusal(found));
          return;
        }
        recipients.push(found);
        recipientsOf.set(session, recipients);
        callback();
      },
      onData(stream, session, callback) {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('error', (error) => callback(error));
        stream.on('end', () => {
          if (stream.sizeExceeded) {
            callback(refusal({ code: 552, message: '5.3.4 The message is too large.' }));
            return;
          }
          const mailFrom = session.envelope.mailFrom;
          inbound
            .receive({
              raw: Buffer.concat(chunks),
              ip: session.remoteAddress,
              helo: session.hostNameAppearsAs || session.clientHostname,
              envelopeFrom: mailFrom ? mailFrom.address : '',
              recipients: recipientsOf.get(session) ?? [],
              envelopeTo: session.envelope.rcptTo.map((entry) => entry.address),
              secure: session.secure,
            })
            .then(
              (refused) => callback(refused ? refusal(refused) : null, 'Queued'),
              (error: unknown) => {
                logger?.error({ err: error }, 'Could not receive a message');
                callback(refusal({ code: 451, message: '4.3.0 Try again later.' }));
              },
            );
        });
      },
    });
  }

  function stop(): Promise<void> {
    const current = server;
    server = undefined;
    state = { ...state, listening: false, port: null };
    return new Promise((resolve) => {
      if (!current) resolve();
      else current.close(() => resolve());
    });
  }

  async function start(): Promise<void> {
    const current = settings.get();
    signature = signatureOf(current);
    const next = build(current);
    next.on('error', (error) => {
      logger?.warn({ err: error }, 'The SMTP server failed');
    });
    const wanted = port ?? current.smtpPort;
    await new Promise<void>((resolve) => {
      const onError = (error: Error) => {
        state = { listening: false, error: error.message, port: null };
        logger?.error({ err: error, port: wanted }, 'The SMTP server could not listen');
        resolve();
      };
      next.server.once('error', onError);
      next.listen(wanted, host, () => {
        next.server.off('error', onError);
        const address = next.server.address();
        state = {
          listening: true,
          error: null,
          port: typeof address === 'object' && address ? address.port : wanted,
        };
        server = next;
        logger?.info({ port: state.port }, 'Receiving mail');
        resolve();
      });
    });
  }

  const unsubscribe = settings.onChange((current) => {
    if (signatureOf(current) === signature) return;
    void stop().then(start);
  });

  return {
    start,
    async close() {
      unsubscribe();
      clearInterval(counter);
      await stop();
    },
    state: (): SmtpListenerState => state,
  };
}

export type SmtpListener = ReturnType<typeof createSmtpListener>;
