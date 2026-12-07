import type { MailTlsMode } from '@ismou-workspace/mail-contracts/api';
import SMTPConnection from 'nodemailer/lib/smtp-connection';

export interface SmtpTarget {
  /** Where to connect: a name, or an address (with `servername` the name TLS checks). */
  host: string;
  port: number;
  security: MailTlsMode;
  /** The certificate's name, when `host` is an address. */
  servername?: string;
  /** The name the client gives (EHLO). */
  name: string;
  auth?: { user: string; pass: string } | undefined;
  /** Refuses to send without TLS, and checks the certificate (MTA-STS, a submission server). */
  requireTls: boolean;
  timeoutMs?: number;
}

export interface SmtpResult {
  accepted: string[];
  /** Each refused recipient, with the server's answer and whether it is final (5xx). */
  rejected: { address: string; response: string; permanent: boolean }[];
}

/** A failure of the whole transaction: `permanent` when the server answered 5xx. */
export class SmtpError extends Error {
  readonly permanent: boolean;

  constructor(message: string, permanent: boolean) {
    super(message);
    this.permanent = permanent;
  }
}

function errorOf(error: unknown): SmtpError {
  const failure = error as { responseCode?: number; response?: string; message?: string };
  const code = failure.responseCode ?? 0;
  return new SmtpError(
    failure.response ?? failure.message ?? 'The server failed.',
    code >= 500 && code < 600,
  );
}

function open(target: SmtpTarget): Promise<SMTPConnection> {
  const connection = new SMTPConnection({
    host: target.host,
    port: target.port,
    secure: target.security === 'tls',
    ignoreTLS: target.security === 'none',
    requireTLS: target.requireTls && target.security !== 'tls',
    opportunisticTLS: !target.requireTls,
    name: target.name,
    connectionTimeout: target.timeoutMs ?? 30_000,
    greetingTimeout: target.timeoutMs ?? 30_000,
    socketTimeout: 5 * 60_000,
    tls: {
      servername: target.servername ?? target.host,
      rejectUnauthorized: target.requireTls,
      minVersion: 'TLSv1.2',
    },
    logger: false,
  });
  return new Promise((resolve, reject) => {
    connection.once('error', (error: unknown) => reject(errorOf(error)));
    connection.connect(() => {
      if (!target.auth) {
        resolve(connection);
        return;
      }
      connection.login({ user: target.auth.user, pass: target.auth.pass }, (error) => {
        if (error) {
          connection.close();
          reject(errorOf(error));
        } else resolve(connection);
      });
    });
  });
}

/** Sends one message to one server, for the envelope's recipients. */
export async function smtpSend(
  target: SmtpTarget,
  envelope: { from: string; to: string[] },
  raw: Buffer,
): Promise<SmtpResult> {
  const connection = await open(target);
  try {
    return await new Promise<SmtpResult>((resolve, reject) => {
      connection.send(envelope, raw, (error, info) => {
        if (error) {
          // Every recipient refused: the server's answer for them all.
          const failure = errorOf(error);
          const rejectedErrors = (
            error as {
              rejectedErrors?: { recipient?: string; response?: string; responseCode?: number }[];
            }
          ).rejectedErrors;
          if (rejectedErrors?.length) {
            resolve({
              accepted: [],
              rejected: rejectedErrors.map((entry) => ({
                address: entry.recipient ?? '',
                response: entry.response ?? failure.message,
                permanent: (entry.responseCode ?? 0) >= 500,
              })),
            });
            return;
          }
          reject(failure);
          return;
        }
        const errors = info?.rejectedErrors ?? [];
        resolve({
          accepted: info?.accepted ?? [],
          rejected: (info?.rejected ?? []).map((address) => {
            const found = errors.find(
              (entry) => (entry as { recipient?: string }).recipient === address,
            ) as { response?: string; responseCode?: number } | undefined;
            return {
              address,
              response: found?.response ?? 'Refused.',
              permanent: (found?.responseCode ?? 550) >= 500,
            };
          }),
        });
      });
    });
  } finally {
    connection.quit();
  }
}

/** Signs in to a submission server and leaves: whether it takes the login, and why not. */
export async function smtpCheck(target: SmtpTarget): Promise<string | null> {
  try {
    const connection = await open(target);
    connection.quit();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}
