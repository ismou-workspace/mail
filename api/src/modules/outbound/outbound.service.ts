import { randomUUID } from 'node:crypto';
import type { CoreActivityClient } from '@ismou-workspace/app-server';
import type { MailDelivery } from '@ismou-workspace/mail-contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import { and, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { getPolicy, validateMx } from 'mailauth/lib/mta-sts';
import type { MailDatabase } from '../../database/mail-database';
import { type DnsResolver, mailauthResolver, normalizeName, orNone } from '../dns/dns-resolver';
import type { DomainService } from '../domains/domain.service';
import { domainOf } from '../mailboxes/mailbox.service';
import type { ServerSettingsService } from '../settings/server-settings.service';
import type { EmailStore } from '../store/email-store';
import { signEmail } from './dkim';
import { deliveryNotice } from './notices';
import { outboundQueue, outboundRecipients, sendCounts } from './queue.entity';
import { SmtpError, type SmtpResult, type SmtpTarget, smtpSend } from './smtp-client';

const MINUTE_MS = 60 * 1000;
/** Waits between attempts: doubling up to 8 hours. */
const RETRY_DELAYS_MS = [5, 10, 20, 40, 60, 120, 240, 480].map((minutes) => minutes * MINUTE_MS);
/** Delivery stops being tried after this long: the sender gets a bounce. */
const GIVE_UP_MS = 5 * 24 * 60 * MINUTE_MS;
/** The sender is told delivery is late after this long. */
const DELAY_NOTICE_MS = 4 * 60 * MINUTE_MS;
/** Finished items stay listed this long. */
const KEEP_FINISHED_MS = 7 * 24 * 60 * MINUTE_MS;
/** At most this many of a domain's servers (and of each one's addresses) are tried. */
const MAX_HOSTS = 5;
const MAX_ADDRESSES = 2;

/** An email still tried, as the administration shows it. */
export interface QueueItem {
  id: string;
  mailboxId: string;
  from: string;
  subject: string;
  /** Delivered recipients aren't listed. */
  recipients: {
    address: string;
    state: 'pending' | 'deferred' | 'failed';
    /** The recipient's server's last answer, when it refused or failed. */
    lastError: string | null;
  }[];
  attempts: number;
  nextAttemptAt: string | null;
  createdAt: string;
}

type QueueRow = typeof outboundQueue.$inferSelect;
type RecipientRow = typeof outboundRecipients.$inferSelect;
type MtaStsPolicy = Awaited<ReturnType<typeof getPolicy>>['policy'];

export type SmtpSender = (
  target: SmtpTarget,
  envelope: { from: string; to: string[] },
  raw: Buffer,
) => Promise<SmtpResult>;

export interface OutboundServiceOptions {
  database: MailDatabase;
  store: EmailStore;
  dns: DnsResolver;
  settings: ServerSettingsService;
  domains: DomainService;
  /** Puts a notice (a bounce) into a hosted mailbox's inbox. */
  notify: (mailboxId: string, raw: Buffer) => Promise<void>;
  /** How delivering a sent email goes, each time that changes. */
  onDelivery?: (emailId: string, delivery: MailDelivery | null) => void;
  activity?: CoreActivityClient;
  logger?: Logger;
  smtp?: SmtpSender;
  /** MTA-STS policies (tests answer without the network). */
  mtaStsPolicy?: (
    domain: string,
    known: MtaStsPolicy | null,
  ) => Promise<Awaited<ReturnType<typeof getPolicy>>>;
  now?: () => Date;
}

const utcDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * What the hosted mailboxes send to other servers: signed with their domain's DKIM key, queued,
 * and delivered to each recipient's servers (or through the relay), tried again for five days
 * with growing waits; senders hear of failures and long delays. Each mailbox sends to at most
 * the daily number of recipients the settings allow.
 */
export function createOutboundService({
  database,
  store,
  dns,
  settings,
  domains,
  notify,
  onDelivery,
  activity,
  logger,
  smtp = smtpSend,
  mtaStsPolicy,
  now = () => new Date(),
}: OutboundServiceOptions) {
  const policies = new Map<string, { policy: MtaStsPolicy; expiresAt: number }>();
  let running: Promise<void> | undefined;

  const storeKey = (id: string) => `q-${id}`;
  function recipientsOf(queueId: string): RecipientRow[] {
    return database
      .select()
      .from(outboundRecipients)
      .where(eq(outboundRecipients.queueId, queueId))
      .all();
  }

  /** What is still to deliver of an email, or failed; `null` once everyone got it. */
  function reportDelivery(queueId: string) {
    const item = database.select().from(outboundQueue).where(eq(outboundQueue.id, queueId)).get();
    if (!item?.emailId) return;
    const recipients = recipientsOf(queueId).flatMap(({ address, state, lastError }) =>
      state === 'delivered'
        ? []
        : [
            {
              address,
              state: state === 'failed' ? ('failed' as const) : ('waiting' as const),
              error: lastError,
            },
          ],
    );
    const waiting = recipients.some((entry) => entry.state === 'waiting');
    const late = now().getTime() - item.createdAt.getTime() >= DELAY_NOTICE_MS;
    onDelivery?.(
      item.emailId,
      recipients.length === 0
        ? null
        : {
            state: !waiting ? 'failed' : late ? 'delayed' : 'waiting',
            recipients,
            since: item.createdAt.toISOString(),
            nextAttemptAt: item.finishedAt ? null : (item.nextAttemptAt?.toISOString() ?? null),
            givesUpAt: item.finishedAt
              ? null
              : new Date(item.createdAt.getTime() + GIVE_UP_MS).toISOString(),
          },
    );
  }

  async function policyOf(domain: string): Promise<MtaStsPolicy | null> {
    const cached = policies.get(domain);
    if (cached && cached.expiresAt > now().getTime()) return cached.policy;
    try {
      const result = mtaStsPolicy
        ? await mtaStsPolicy(domain, cached?.policy ?? null)
        : await getPolicy(domain, cached?.policy ?? null, {
            resolver: mailauthResolver(dns),
            timeout: 20_000,
          });
      if (result.status === 'not_found' || result.status === 'errored') {
        // A policy once found keeps applying while it can't be read again (RFC 8461 5.1).
        return result.status === 'errored' ? (cached?.policy ?? null) : null;
      }
      policies.set(domain, {
        policy: result.policy,
        expiresAt: now().getTime() + Math.min(result.policy.maxAge ?? 86_400, 86_400) * 1000,
      });
      return result.policy;
    } catch {
      return cached?.policy ?? null;
    }
  }

  /** A domain's mail servers, best first: its MX, else the domain itself; `null` for a null MX. */
  async function mailServersOf(domain: string): Promise<string[] | null> {
    const records = await orNone(dns.mx(domain));
    if (records.length === 1 && normalizeName(records[0]?.exchange ?? '') === '') return null;
    if (records.length === 0) return [domain];
    return records
      .sort((left, right) => left.priority - right.priority)
      .map((record) => normalizeName(record.exchange))
      .filter((exchange) => exchange !== '')
      .slice(0, MAX_HOSTS);
  }

  interface Outcome {
    address: string;
    state: 'delivered' | 'deferred' | 'failed';
    error: string | null;
  }

  function outcomesOf(result: SmtpResult, recipients: readonly string[]): Outcome[] {
    const accepted = new Set(result.accepted.map((address) => address.toLowerCase()));
    return recipients.map((address) => {
      if (accepted.has(address)) return { address, state: 'delivered', error: null };
      const refusal = result.rejected.find((entry) => entry.address.toLowerCase() === address);
      return {
        address,
        state: refusal?.permanent === false ? 'deferred' : 'failed',
        error: refusal?.response ?? 'Refused.',
      };
    });
  }

  /** One domain's recipients, through its servers in turn. */
  async function deliverToDomain(
    domain: string,
    recipients: string[],
    envelopeFrom: string,
    raw: Buffer,
  ): Promise<Outcome[]> {
    const current = settings.get();
    const all = (state: Outcome['state'], error: string) =>
      recipients.map((address) => ({ address, state, error }));
    let servers: string[] | null;
    try {
      servers = await mailServersOf(domain);
    } catch (error) {
      return all('deferred', `The DNS did not answer for ${domain}: ${(error as Error).message}`);
    }
    if (servers === null) return all('failed', `${domain} accepts no mail (null MX).`);
    const policy = await policyOf(domain);
    const enforced = policy?.mode === 'enforce';
    if (enforced) {
      servers = servers.filter((server) => validateMx(server, policy).valid);
      if (servers.length === 0) {
        return all('deferred', `No mail server of ${domain} matches its MTA-STS policy.`);
      }
    }
    let lastError = `No mail server of ${domain} could be reached.`;
    for (const server of servers) {
      let addresses: string[];
      try {
        addresses = current.ipv4Only
          ? (await orNone(dns.a(server))).slice(0, MAX_ADDRESSES)
          : [server];
      } catch (error) {
        lastError = `The DNS did not answer for ${server}: ${(error as Error).message}`;
        continue;
      }
      if (addresses.length === 0) {
        lastError = `${server} has no IPv4 address.`;
        continue;
      }
      for (const address of addresses) {
        try {
          const result = await smtp(
            {
              host: address,
              servername: server,
              port: 25,
              security: 'starttls',
              name: settings.hostname(),
              requireTls: enforced,
            },
            { from: envelopeFrom, to: recipients },
            raw,
          );
          return outcomesOf(result, recipients);
        } catch (error) {
          if (error instanceof SmtpError && error.permanent) {
            return all('failed', `${server}: ${error.message}`);
          }
          lastError = `${server}: ${(error as Error).message}`;
        }
      }
    }
    return all('deferred', lastError);
  }

  async function deliverThroughRelay(
    recipients: string[],
    envelopeFrom: string,
    raw: Buffer,
  ): Promise<Outcome[]> {
    const relay = settings.get().relay;
    if (!relay)
      return recipients.map((address) => ({
        address,
        state: 'deferred',
        error: 'No relay is set.',
      }));
    try {
      const result = await smtp(
        {
          host: relay.host,
          port: relay.port,
          security: relay.security,
          name: settings.hostname(),
          auth:
            relay.username && relay.password
              ? { user: relay.username, pass: relay.password }
              : undefined,
          requireTls: relay.security !== 'none',
        },
        { from: envelopeFrom, to: recipients },
        raw,
      );
      return outcomesOf(result, recipients);
    } catch (error) {
      const permanent = error instanceof SmtpError && error.permanent;
      return recipients.map((address) => ({
        address,
        state: permanent ? 'failed' : 'deferred',
        error: `The relay: ${(error as Error).message}`,
      }));
    }
  }

  async function tellSender(
    item: QueueRow,
    kind: 'failed' | 'delayed',
    recipients: RecipientRow[],
    raw: Buffer,
  ) {
    try {
      const notice = await deliveryNotice({
        kind,
        hostname: settings.hostname(),
        to: item.envelopeFrom,
        subject: item.subject,
        recipients: recipients.map((entry) => ({ address: entry.address, error: entry.lastError })),
        original: raw,
      });
      await notify(item.mailboxId, notice);
    } catch (error) {
      logger?.warn({ err: error, queueId: item.id }, 'Could not tell the sender about a delivery');
    }
  }

  async function finish(item: QueueRow, raw: Buffer | undefined) {
    const at = now();
    const recipients = recipientsOf(item.id);
    const failed = recipients.filter((entry) => entry.state === 'failed');
    database
      .update(outboundQueue)
      .set({ finishedAt: at, nextAttemptAt: null })
      .where(eq(outboundQueue.id, item.id))
      .run();
    reportDelivery(item.id);
    if (failed.length > 0) {
      if (raw) await tellSender(item, 'failed', failed, raw);
      void activity?.record({
        level: 'warn',
        action: 'mail:delivery-failed',
        accountId: null,
        details: { mailboxId: item.mailboxId, queueId: item.id, recipients: failed.length },
      });
    }
    await store.delete(storeKey(item.id));
  }

  async function attempt(item: QueueRow): Promise<void> {
    const at = now();
    const waiting = recipientsOf(item.id).filter(
      (entry) => entry.state === 'pending' || entry.state === 'deferred',
    );
    let raw: Buffer | undefined;
    try {
      raw = await store.read(storeKey(item.id));
    } catch {
      raw = undefined;
    }
    if (!raw) {
      for (const entry of waiting)
        setRecipient(item.id, entry.address, 'failed', 'The email was lost.');
      await finish(item, undefined);
      return;
    }
    const expired = at.getTime() - item.createdAt.getTime() > GIVE_UP_MS;
    if (waiting.length > 0 && !expired) {
      const outcomes: Outcome[] = [];
      if (settings.get().outbound === 'relay') {
        outcomes.push(
          ...(await deliverThroughRelay(
            waiting.map((entry) => entry.address),
            item.envelopeFrom,
            raw,
          )),
        );
      } else {
        const byDomain = new Map<string, string[]>();
        for (const entry of waiting) {
          const domain = domainOf(entry.address);
          byDomain.set(domain, [...(byDomain.get(domain) ?? []), entry.address]);
        }
        for (const [domain, recipients] of byDomain) {
          outcomes.push(...(await deliverToDomain(domain, recipients, item.envelopeFrom, raw)));
        }
      }
      for (const outcome of outcomes)
        setRecipient(item.id, outcome.address, outcome.state, outcome.error);
    }
    const remaining = recipientsOf(item.id).filter(
      (entry) => entry.state === 'pending' || entry.state === 'deferred',
    );
    if (remaining.length > 0 && expired) {
      for (const entry of remaining) {
        setRecipient(
          item.id,
          entry.address,
          'failed',
          `Gave up after five days: ${entry.lastError ?? 'no answer'}`,
        );
      }
    }
    if (remaining.length === 0 || expired) {
      await finish(item, raw);
      return;
    }
    const attempts = item.attempts + 1;
    const delay =
      RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)] ?? RETRY_DELAYS_MS[0];
    database
      .update(outboundQueue)
      .set({ attempts, nextAttemptAt: new Date(at.getTime() + (delay ?? MINUTE_MS)) })
      .where(eq(outboundQueue.id, item.id))
      .run();
    reportDelivery(item.id);
    if (!item.delayNotifiedAt && at.getTime() - item.createdAt.getTime() >= DELAY_NOTICE_MS) {
      database
        .update(outboundQueue)
        .set({ delayNotifiedAt: at })
        .where(eq(outboundQueue.id, item.id))
        .run();
      await tellSender(item, 'delayed', remaining, raw);
    }
  }

  function setRecipient(
    queueId: string,
    address: string,
    state: RecipientRow['state'],
    error: string | null,
  ) {
    database
      .update(outboundRecipients)
      .set({ state, lastError: error, updatedAt: now() })
      .where(and(eq(outboundRecipients.queueId, queueId), eq(outboundRecipients.address, address)))
      .run();
  }

  async function runDue(): Promise<void> {
    const due = database
      .select()
      .from(outboundQueue)
      .where(and(isNull(outboundQueue.finishedAt), lte(outboundQueue.nextAttemptAt, now())))
      .all();
    for (const item of due) {
      await attempt(item).catch((error: unknown) => {
        logger?.error({ err: error, queueId: item.id }, 'A delivery attempt failed');
      });
    }
  }

  return {
    /** Refuses (429) recipients past the mailbox's daily limit. */
    checkLimit(mailboxId: string, recipients: number): void {
      const limit = settings.get().dailyRecipientLimit;
      const current =
        database
          .select({ count: sendCounts.count })
          .from(sendCounts)
          .where(and(eq(sendCounts.mailboxId, mailboxId), eq(sendCounts.day, utcDay(now()))))
          .get()?.count ?? 0;
      if (current + recipients > limit) {
        throw new HTTPException(429, {
          message: `This mailbox may send to ${limit} recipients a day: try again tomorrow.`,
        });
      }
    },

    /** Whether the sender's domain has a key to sign with. */
    canSign: (fromAddress: string) => Boolean(domains.signingKey(domainOf(fromAddress))),

    /**
     * Counts recipients against the mailbox's daily limit: refuses (429) what would exceed it,
     * counting nothing then.
     */
    reserve(mailboxId: string, recipients: number): void {
      database.transaction(() => {
        this.checkLimit(mailboxId, recipients);
        database
          .insert(sendCounts)
          .values({ mailboxId, day: utcDay(now()), count: recipients })
          .onConflictDoUpdate({
            target: [sendCounts.mailboxId, sendCounts.day],
            set: { count: sql`${sendCounts.count} + ${recipients}` },
          })
          .run();
      });
    },

    /** Signs an email with its sender's domain key: `undefined` when the domain may not send. */
    async sign(raw: Buffer, fromAddress: string): Promise<Buffer | undefined> {
      const domain = domainOf(fromAddress);
      const key = domains.signingKey(domain);
      return key ? signEmail(raw, { domain, ...key }) : undefined;
    },

    /** Queues a signed email for other servers' recipients, and tries it at once. */
    async enqueue(input: {
      mailboxId: string;
      /** The email sent: it is told how delivering it goes. */
      emailId: string | null;
      envelopeFrom: string;
      recipients: readonly string[];
      /** Recipients already known to fail, told with the others. */
      failed?: readonly { address: string; error: string }[];
      subject: string;
      raw: Buffer;
    }): Promise<string> {
      const id = randomUUID();
      const at = now();
      await store.write(storeKey(id), input.raw);
      database.transaction(() => {
        database
          .insert(outboundQueue)
          .values({
            id,
            mailboxId: input.mailboxId,
            emailId: input.emailId,
            envelopeFrom: input.envelopeFrom,
            subject: input.subject,
            attempts: 0,
            nextAttemptAt: at,
            delayNotifiedAt: null,
            finishedAt: null,
            createdAt: at,
          })
          .run();
        for (const address of new Set(
          input.recipients.map((recipient) => recipient.toLowerCase()),
        )) {
          database
            .insert(outboundRecipients)
            .values({ queueId: id, address, state: 'pending', lastError: null, updatedAt: at })
            .run();
        }
        for (const { address, error } of input.failed ?? []) {
          database
            .insert(outboundRecipients)
            .values({ queueId: id, address, state: 'failed', lastError: error, updatedAt: at })
            .run();
        }
      });
      this.kick();
      return id;
    },

    /** Runs what is due now, unless a run is under way. */
    kick(): Promise<void> {
      running ??= runDue().finally(() => {
        running = undefined;
      });
      return running;
    },

    /** Drops what finished a week ago. */
    purge(): void {
      database
        .delete(outboundQueue)
        .where(lt(outboundQueue.finishedAt, new Date(now().getTime() - KEEP_FINISHED_MS)))
        .run();
    },

    /** What is still tried, and to whom: a delivered recipient, or a finished item, is not. */
    list(): { items: QueueItem[] } {
      const items = database
        .select()
        .from(outboundQueue)
        .where(isNull(outboundQueue.finishedAt))
        .orderBy(outboundQueue.createdAt)
        .all();
      const recipients = items.length
        ? database
            .select()
            .from(outboundRecipients)
            .where(
              inArray(
                outboundRecipients.queueId,
                items.map((item) => item.id),
              ),
            )
            .all()
        : [];
      return {
        items: items.reverse().map((item) => ({
          id: item.id,
          mailboxId: item.mailboxId,
          from: item.envelopeFrom,
          subject: item.subject,
          recipients: recipients.flatMap(({ queueId, address, state, lastError }) =>
            queueId === item.id && state !== 'delivered' ? [{ address, state, lastError }] : [],
          ),
          attempts: item.attempts,
          nextAttemptAt: item.nextAttemptAt?.toISOString() ?? null,
          createdAt: item.createdAt.toISOString(),
        })),
      };
    },

    async retry(id: string): Promise<void> {
      const item = database.select().from(outboundQueue).where(eq(outboundQueue.id, id)).get();
      if (!item || item.finishedAt)
        throw new HTTPException(404, { message: 'Nothing waits under this id.' });
      database
        .update(outboundQueue)
        .set({ nextAttemptAt: now() })
        .where(eq(outboundQueue.id, id))
        .run();
      await this.kick();
    },

    /** Tries delivering a sent email again now; `409` once nothing is left to try. */
    async retryEmail(emailId: string): Promise<void> {
      const item = database
        .select({ id: outboundQueue.id })
        .from(outboundQueue)
        .where(and(eq(outboundQueue.emailId, emailId), isNull(outboundQueue.finishedAt)))
        .get();
      if (!item)
        throw new HTTPException(409, { message: 'Nothing is left to deliver for this email.' });
      // A run under way may have passed it already.
      await running;
      await this.retry(item.id);
    },

    /** Gives up on an email: its waiting recipients fail, its sender gets a bounce. */
    async cancel(id: string): Promise<void> {
      const item = database.select().from(outboundQueue).where(eq(outboundQueue.id, id)).get();
      if (!item || item.finishedAt)
        throw new HTTPException(404, { message: 'Nothing waits under this id.' });
      for (const entry of recipientsOf(id)) {
        if (entry.state === 'pending' || entry.state === 'deferred') {
          setRecipient(id, entry.address, 'failed', 'An administrator stopped its delivery.');
        }
      }
      const raw = await store.read(storeKey(id)).catch(() => undefined);
      await finish(item, raw);
    },

    /** Waits for a run under way (tests, shutdown). */
    idle: () => running ?? Promise.resolve(),
  };
}

export type OutboundService = ReturnType<typeof createOutboundService>;
