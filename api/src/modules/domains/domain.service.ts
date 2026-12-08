import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { CoreActivityClient } from '@ismou-workspace/app-server';
import {
  MAIL_DOMAIN_GRACE_HOURS,
  MAIL_LIVE_TOPICS,
  MAIL_MAX_ACCOUNT_DOMAINS,
  type MailDomain,
  type MailDomainChange,
  type MailDomainCreation,
} from '@ismou-workspace/mail-contracts/api';
import type { Logger, SecretBox } from '@ismou-workspace/server-kit';
import { and, eq, ne } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { getDomain } from 'tldts';
import type { MailDatabase } from '../../database/mail-database';
import type { MailChanges } from '../changes/mail-changes';
import { dnsHostOf } from '../dns/dns-hosts';
import type { DnsResolver } from '../dns/dns-resolver';
import { domainDns } from '../dns/domain-dns';
import type { ServerSettingsService } from '../settings/server-settings.service';
import { domains } from './domain.entity';
import { checkDomainRecords, requiredRecordsPass } from './domain-checks';

type DomainRow = typeof domains.$inferSelect;

const HOUR_MS = 60 * 60 * 1000;
/** A pending domain is checked again this often (its records appear by themselves)... */
const PENDING_CHECK_MS = 10 * 60 * 1000;
/** ...for this long; then as often as the others. */
const PENDING_FAST_CHECKS_MS = 48 * HOUR_MS;
const CHECK_MS = 6 * HOUR_MS;

/** Who asks: an account, maybe administering the platform's apps. */
export interface DomainActor {
  id: string;
  administrator: boolean;
}

/** The zone a domain's records go in: its registered domain (`example.co.uk`). */
const zoneOf = (name: string) => getDomain(name) ?? name;

/** A DKIM key pair: the private key in PEM, the public one as a record's `p=`. */
function dkimKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

/** A selector naming the month its key was made: `ismou202612`, then `ismou202612b`... */
function selectorFor(now: Date, taken: readonly string[]): string {
  const base = `ismou${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  if (!taken.includes(base)) return base;
  for (let index = 1; ; index += 1) {
    const candidate = `${base}${String.fromCharCode(97 + ((index - 1) % 26))}${index > 26 ? index : ''}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

export interface DomainServiceOptions {
  database: MailDatabase;
  secrets: SecretBox;
  dns: DnsResolver;
  settings: ServerSettingsService;
  activity?: CoreActivityClient;
  changes?: MailChanges;
  /** A domain's status changed: whether its mailboxes may send with it. */
  onStatusChanged?: (domainId: string) => void;
  logger?: Logger;
  /** How many mailboxes each domain has, by domain id. */
  mailboxCounts: () => Map<string, number>;
  /** Whether a mailbox is one of the domain's (its postmaster's). */
  isMailboxOfDomain: (mailboxId: string, domainId: string) => boolean;
  now?: () => Date;
}

/**
 * The platform's mail domains: their DKIM keys, the records they need checked (now, and every
 * so often after), and whether they may send: verified, or failing for less than
 * `MAIL_DOMAIN_GRACE_HOURS` (a DNS hiccup stops nothing).
 */
export function createDomainService({
  database,
  secrets,
  dns,
  settings,
  activity,
  changes: reports,
  onStatusChanged,
  logger,
  mailboxCounts,
  isMailboxOfDomain,
  now = () => new Date(),
}: DomainServiceOptions) {
  const find = (id: string) => database.select().from(domains).where(eq(domains.id, id)).get();

  function require(id: string): DomainRow {
    const row = find(id);
    if (!row) throw new HTTPException(404, { message: 'No such domain.' });
    return row;
  }

  function view(row: DomainRow, counts = mailboxCounts()): MailDomain {
    const zone = zoneOf(row.name);
    return {
      id: row.id,
      name: row.name,
      ownerId: row.ownerId,
      zone,
      dnsHost: dnsHostOf(row.nameServers ?? [], zone),
      status: row.status,
      addressPolicy: row.addressPolicy,
      postmasterMailboxId: row.postmasterMailboxId,
      dkimSelector: row.dkimSelector,
      records: row.records,
      mailboxes: counts.get(row.id) ?? 0,
      checkedAt: row.checkedAt?.toISOString() ?? null,
      verifiedAt: row.verifiedAt?.toISOString() ?? null,
      failingSince: row.failingSince?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  function canSendRow(row: DomainRow): boolean {
    if (row.status === 'verified') return true;
    return (
      row.status === 'degraded' &&
      row.failingSince !== null &&
      now().getTime() - row.failingSince.getTime() < MAIL_DOMAIN_GRACE_HOURS * HOUR_MS
    );
  }

  /** Domains changed for these accounts (owners, the actor): their lists and capabilities. */
  const reportTo = (...accountIds: (string | null | undefined)[]) =>
    reports?.topic(MAIL_LIVE_TOPICS.domains, ...accountIds);

  /** The established domain of a name: verified, or verified once and failing since. */
  const establishedByName = (name: string) =>
    database
      .select()
      .from(domains)
      .where(and(eq(domains.name, name.toLowerCase()), ne(domains.status, 'pending')))
      .get();

  async function check(row: DomainRow, actorId: string | null): Promise<DomainRow> {
    // Asked of the domain's own name servers: the same answer at every check, no cache between.
    const own = await domainDns(dns, row.name, zoneOf(row.name));
    const nameServers = own.nameServers.length > 0 ? own.nameServers : (row.nameServers ?? []);
    const records = await checkDomainRecords(
      own.resolver,
      {
        name: row.name,
        dkimSelector: row.dkimSelector,
        dkimPublicKey: row.dkimPublicKey,
        nextDkim:
          row.nextDkimSelector && row.nextDkimPublicKey
            ? { selector: row.nextDkimSelector, publicKey: row.nextDkimPublicKey }
            : null,
      },
      settings.get(),
    );
    const at = now();
    let changes: Partial<DomainRow> = { records, nameServers, checkedAt: at };
    // A rotation ends once the new key is published: it signs from then on.
    const nextRecord = records.find(
      (entry) => entry.kind === 'dkim' && entry.name.startsWith(`${row.nextDkimSelector}.`),
    );
    if (row.nextDkimSelector && nextRecord?.status === 'ok') {
      changes = {
        ...changes,
        dkimSelector: row.nextDkimSelector,
        dkimPrivateKey: row.nextDkimPrivateKey ?? row.dkimPrivateKey,
        dkimPublicKey: row.nextDkimPublicKey ?? row.dkimPublicKey,
        nextDkimSelector: null,
        nextDkimPrivateKey: null,
        nextDkimPublicKey: null,
        records: records
          .filter((entry) => entry !== nextRecord && !(entry.kind === 'dkim' && entry.required))
          .concat({ ...nextRecord, required: true, message: null }),
      };
    }
    const passes = requiredRecordsPass(changes.records ?? records);
    // Another claim got there first: its key is the one published.
    if (row.status === 'pending' && establishedByName(row.name)) {
      database.delete(domains).where(eq(domains.id, row.id)).run();
      reportTo(row.ownerId, actorId);
      throw new HTTPException(409, { message: `${row.name} is already set up here.` });
    }
    if (passes) {
      changes = {
        ...changes,
        status: 'verified',
        verifiedAt: row.verifiedAt ?? at,
        failingSince: null,
      };
    } else if (row.status === 'verified' || row.status === 'degraded') {
      changes = { ...changes, status: 'degraded', failingSince: row.failingSince ?? at };
    } else {
      changes = { ...changes, status: 'pending' };
    }
    const otherClaims = and(eq(domains.name, row.name), ne(domains.id, row.id));
    const dropped =
      changes.status === 'verified' && row.status === 'pending'
        ? database.select().from(domains).where(otherClaims).all()
        : [];
    database.transaction(() => {
      database.update(domains).set(changes).where(eq(domains.id, row.id)).run();
      // Its own key published proves it holds the DNS: the other claims of the name go.
      if (dropped.length > 0) database.delete(domains).where(otherClaims).run();
    });
    const updated = require(row.id);
    reportTo(row.ownerId, actorId, ...dropped.map((claim) => claim.ownerId));
    if (updated.status !== row.status) onStatusChanged?.(row.id);
    if (updated.status !== row.status && updated.status !== 'pending') {
      void activity?.record({
        level: updated.status === 'verified' ? 'info' : 'warn',
        action: updated.status === 'verified' ? 'mail:domain-verified' : 'mail:domain-degraded',
        accountId: actorId,
        details: { domainId: row.id, domain: row.name },
      });
    }
    return updated;
  }

  /** A domain the actor may see and manage: its own, or any for administrators. */
  function reachable(id: string, actor: DomainActor): DomainRow {
    const row = require(id);
    if (!actor.administrator && row.ownerId !== actor.id) {
      throw new HTTPException(404, { message: 'No such domain.' });
    }
    return row;
  }

  return {
    /** Every domain (administrators), or the account's own. */
    list(actor?: DomainActor): MailDomain[] {
      const counts = mailboxCounts();
      return database
        .select()
        .from(domains)
        .where(actor && !actor.administrator ? eq(domains.ownerId, actor.id) : undefined)
        .orderBy(domains.name)
        .all()
        .map((row) => view(row, counts));
    },

    get: (id: string, actor?: DomainActor) => view(actor ? reachable(id, actor) : require(id)),

    reachable,

    find,

    /** The domain set up for a name (a claim still pending isn't). */
    findByName: establishedByName,

    /** The verified domains, for addresses to be made on. */
    verified(): DomainRow[] {
      return database.select().from(domains).where(eq(domains.status, 'verified')).all();
    },

    /**
     * A domain to set up: the platform's (`platform`), or `actorId`'s own. Its DKIM key is made
     * now: published, it proves the DNS is the claimant's.
     */
    async create(
      input: MailDomainCreation & { name: string },
      actorId: string,
    ): Promise<MailDomain> {
      const name = input.name.toLowerCase();
      const ownerId = input.platform ? null : actorId;
      if (establishedByName(name)) {
        throw new HTTPException(409, { message: `${name} is already set up here.` });
      }
      const claims = database.select().from(domains).where(eq(domains.name, name)).all();
      if (claims.some((claim) => claim.ownerId === ownerId)) {
        throw new HTTPException(409, { message: `${name} is being set up already.` });
      }
      if (
        ownerId !== null &&
        database.select().from(domains).where(eq(domains.ownerId, ownerId)).all().length >=
          MAIL_MAX_ACCOUNT_DOMAINS
      ) {
        throw new HTTPException(409, {
          message: `An account has at most ${MAIL_MAX_ACCOUNT_DOMAINS} domains.`,
        });
      }
      const key = dkimKeyPair();
      const at = now();
      const id = randomUUID();
      database
        .insert(domains)
        .values({
          id,
          name,
          ownerId,
          status: 'pending',
          addressPolicy:
            ownerId === null ? (input.addressPolicy ?? 'administrators') : 'administrators',
          postmasterMailboxId: null,
          dkimSelector: selectorFor(at, []),
          dkimPrivateKey: secrets.seal(key.privateKey),
          dkimPublicKey: key.publicKey,
          records: [],
          createdAt: at,
        })
        .run();
      void activity?.record({
        level: 'info',
        action: 'mail:domain-added',
        accountId: actorId,
        details: { domainId: id, domain: name, ownerId },
      });
      return view(await check(require(id), actorId));
    },

    /** Changes a domain (`actorId`: who asked, told of it too). */
    update(id: string, change: MailDomainChange, actorId?: string): MailDomain {
      const row = require(id);
      if (change.postmasterMailboxId && !isMailboxOfDomain(change.postmasterMailboxId, id)) {
        throw new HTTPException(400, {
          message: "The postmaster's mailbox must be one of the domain's.",
        });
      }
      database
        .update(domains)
        .set({
          ...(change.addressPolicy ? { addressPolicy: change.addressPolicy } : {}),
          ...(change.postmasterMailboxId !== undefined
            ? { postmasterMailboxId: change.postmasterMailboxId }
            : {}),
        })
        .where(eq(domains.id, id))
        .run();
      reportTo(row.ownerId, actorId);
      return view(require(id));
    },

    delete(id: string, actorId: string): void {
      const row = require(id);
      if ((mailboxCounts().get(id) ?? 0) > 0) {
        throw new HTTPException(409, { message: 'Delete the mailboxes of the domain first.' });
      }
      database.delete(domains).where(eq(domains.id, id)).run();
      reportTo(row.ownerId, actorId);
      void activity?.record({
        level: 'info',
        action: 'mail:domain-removed',
        accountId: actorId,
        details: { domainId: id, domain: row.name },
      });
    },

    /** Its records checked now; within `minIntervalMs` of the last check, as they were. */
    async check(id: string, actorId: string | null, minIntervalMs = 0): Promise<MailDomain> {
      const row = require(id);
      if (row.checkedAt && now().getTime() - row.checkedAt.getTime() < minIntervalMs) {
        return view(row);
      }
      return view(await check(row, actorId));
    },

    /**
     * An account goes: its domains with it, but those still holding others' mailboxes, which
     * become the platform's.
     */
    deleteOwnedBy(ownerId: string): void {
      const counts = mailboxCounts();
      const owned = database.select().from(domains).where(eq(domains.ownerId, ownerId)).all();
      for (const row of owned) {
        if ((counts.get(row.id) ?? 0) > 0) {
          database
            .update(domains)
            .set({ ownerId: null, addressPolicy: 'administrators' })
            .where(eq(domains.id, row.id))
            .run();
        } else {
          database.delete(domains).where(eq(domains.id, row.id)).run();
        }
      }
    },

    /** A new key to publish: the current one keeps signing until it is found. */
    async rotateKey(id: string, actorId: string): Promise<MailDomain> {
      const row = require(id);
      const key = dkimKeyPair();
      database
        .update(domains)
        .set({
          nextDkimSelector: selectorFor(now(), [row.dkimSelector]),
          nextDkimPrivateKey: secrets.seal(key.privateKey),
          nextDkimPublicKey: key.publicKey,
        })
        .where(eq(domains.id, id))
        .run();
      return view(await check(require(id), actorId));
    },

    /** Checks the domains whose turn it is (the scheduler's). */
    async checkDue(): Promise<void> {
      const at = now().getTime();
      for (const row of database.select().from(domains).all()) {
        const interval =
          row.status === 'pending' && at - row.createdAt.getTime() < PENDING_FAST_CHECKS_MS
            ? PENDING_CHECK_MS
            : CHECK_MS;
        if (row.checkedAt && at - row.checkedAt.getTime() < interval) continue;
        await check(row, null).catch((error: unknown) => {
          logger?.warn({ err: error, domainId: row.id }, 'Could not check a mail domain');
        });
      }
    },

    canSend(domainId: string | null): boolean {
      const row = domainId ? find(domainId) : undefined;
      return row ? canSendRow(row) : false;
    },

    /** The key a domain signs with: `undefined` when it can't send. */
    signingKey(name: string): { selector: string; privateKey: string } | undefined {
      const row = this.findByName(name);
      if (!row || !canSendRow(row)) return undefined;
      const privateKey = secrets.open(row.dkimPrivateKey);
      return privateKey ? { selector: row.dkimSelector, privateKey } : undefined;
    },

    /** Domains `accountId` may make its own address on: the open ones, and its own. */
    addressableBy(accountId: string): DomainRow[] {
      return this.verified().filter(
        (row) =>
          row.ownerId === accountId || (row.ownerId === null && row.addressPolicy === 'everyone'),
      );
    },
  };
}

export type DomainService = ReturnType<typeof createDomainService>;
