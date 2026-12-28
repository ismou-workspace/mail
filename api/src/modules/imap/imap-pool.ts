import type { MailServerEndpoint } from '@ismou-workspace/mail-contracts/api';
import type { Logger } from '@ismou-workspace/server-kit';
import { ImapFlow } from 'imapflow';

/** An idle connection closes after this long. */
const IDLE_CLOSE_MS = 5 * 60 * 1000;

export interface ImapAccount {
  endpoint: MailServerEndpoint;
  username: string;
  password: string;
  /** The certificate's name, when the endpoint's host is an address. */
  servername?: string;
}

/** A client of one IMAP account, signed in (imapflow, or a fake in tests). */
export type ImapClient = ImapFlow;

/** How the app signs in to an IMAP account (tests replace it). */
export type ImapConnector = (account: ImapAccount) => Promise<ImapClient>;

/** Signs in to an IMAP server: TLS, STARTTLS (required, never skipped), or neither. */
export const connectImap: ImapConnector = async ({ endpoint, username, password, servername }) => {
  const client = new ImapFlow({
    host: endpoint.host,
    port: endpoint.port,
    ...(servername && { servername }),
    secure: endpoint.security === 'tls',
    doSTARTTLS:
      endpoint.security === 'starttls' ? true : endpoint.security === 'none' ? false : undefined,
    auth: { user: username, pass: password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  } as ConstructorParameters<typeof ImapFlow>[0]);
  // A connection dropping later is noticed at its next use: nothing to throw from here.
  client.on('error', () => {});
  await client.connect();
  return client;
};

/** Why signing in failed, in words to show. */
export function imapFailure(error: unknown): string {
  const failure = error as {
    authenticationFailed?: boolean;
    responseText?: string;
    code?: string;
    message?: string;
  };
  if (failure.authenticationFailed) {
    return failure.responseText
      ? `The server refused the sign-in: ${failure.responseText}`
      : 'The server refused the name or the password.';
  }
  if (failure.code === 'ENOTFOUND') return 'No such server.';
  if (failure.code === 'ECONNREFUSED') return 'The server refused the connection.';
  if (failure.code === 'ETIMEDOUT' || failure.code === 'CONNECT_TIMEOUT') {
    return 'The server did not answer.';
  }
  return failure.message ?? 'The server could not be reached.';
}

interface PooledClient {
  client: Promise<ImapClient>;
  timer: NodeJS.Timeout | undefined;
  busy: number;
}

export interface ImapPoolOptions {
  connect?: ImapConnector;
  logger?: Logger;
}

/**
 * One connection per linked mailbox, kept while it is used and closed once idle: lists, reads
 * and changes go through it in turn (imapflow's mailbox locks), reconnecting after a failure.
 */
export function createImapPool({ connect = connectImap, logger }: ImapPoolOptions = {}) {
  const clients = new Map<string, PooledClient>();

  function release(mailboxId: string) {
    const pooled = clients.get(mailboxId);
    if (!pooled) return;
    clients.delete(mailboxId);
    if (pooled.timer) clearTimeout(pooled.timer);
    void pooled.client.then(
      (client) => client.logout().catch(() => client.close()),
      () => {},
    );
  }

  return {
    /** Runs `work` with the mailbox's connection; a failed connection is dropped. */
    async use<T>(
      mailboxId: string,
      account: () => ImapAccount,
      work: (client: ImapClient) => Promise<T>,
    ): Promise<T> {
      let pooled = clients.get(mailboxId);
      // A connection the server dropped while idle: a new one.
      if (pooled && pooled.busy === 0) {
        const stale = await pooled.client.then(
          (client) => !client.usable,
          () => true,
        );
        if (stale) {
          release(mailboxId);
          pooled = undefined;
        }
      }
      if (!pooled) {
        pooled = { client: connect(account()), timer: undefined, busy: 0 };
        clients.set(mailboxId, pooled);
      }
      const current = pooled;
      if (current.timer) clearTimeout(current.timer);
      current.busy += 1;
      try {
        const client = await current.client;
        if (!client.usable)
          throw Object.assign(new Error('The connection closed.'), { code: 'CLOSED' });
        return await work(client);
      } catch (error) {
        if (clients.get(mailboxId) === current) release(mailboxId);
        logger?.debug({ err: error, mailboxId }, 'IMAP work failed');
        throw error;
      } finally {
        current.busy -= 1;
        if (current.busy === 0 && clients.get(mailboxId) === current) {
          current.timer = setTimeout(() => release(mailboxId), IDLE_CLOSE_MS);
          current.timer.unref();
        }
      }
    },

    /** Closes the mailbox's connection (its settings changed, or it went). */
    release,

    closeAll() {
      for (const mailboxId of [...clients.keys()]) release(mailboxId);
    },
  };
}

export type ImapPool = ReturnType<typeof createImapPool>;
