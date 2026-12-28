import {
  type CoreActivityClient,
  type CoreChangesClient,
  createPlatform,
  type PlatformConfig,
} from '@ismou-workspace/app-server';
import type { NotificationInput } from '@ismou-workspace/contracts';
import { MAIL_TRASH_DAYS } from '@ismou-workspace/mail-contracts';
import {
  createApiApp,
  createGuardedFetch,
  type fetchFromPublicWeb,
  type Logger,
  type SecretBox,
} from '@ismou-workspace/server-kit';
import { appIconSvg } from '@ismou-workspace/ui/brand';
import type { MailDatabase } from './database/mail-database';
import type { MailConfig } from './mail.config';
import { mailManifest } from './mail.manifest';
import { createMailChanges } from './modules/changes/mail-changes';
import { createSystemDnsResolver, type DnsResolver } from './modules/dns/dns-resolver';
import { createDomainService } from './modules/domains/domain.service';
import { createDispatch } from './modules/emails/dispatch';
import { createEmailRepository } from './modules/emails/email.repository';
import { createSendingService } from './modules/emails/sending.service';
import { createUnsubscribeService } from './modules/emails/unsubscribe.service';
import { createUnsubscriptions } from './modules/emails/unsubscriptions';
import { createImageRoutes } from './modules/images/image.routes';
import type { fetchRemoteImage } from './modules/images/remote-image';
import { createImapCheck } from './modules/imap/imap-check.service';
import { connectImap, createImapPool, type ImapConnector } from './modules/imap/imap-pool';
import { createDeliveryService } from './modules/inbound/delivery.service';
import { createInboundService } from './modules/inbound/inbound.service';
import { createSmtpListener } from './modules/inbound/smtp-listener';
import { createInvitationProvider } from './modules/invitations/invitation.providers';
import { createInvitationQueue } from './modules/invitations/queue';
import { createInvitationSending } from './modules/invitations/send';
import { createSenderCheck } from './modules/invitations/sender';
import { createDueTimer } from './modules/jobs/due-timer';
import { startJobs } from './modules/jobs/scheduler';
import { createLinkService } from './modules/links/link.service';
import { AUTOCONFIG_MAX_BYTES } from './modules/links/link-discovery';
import {
  createLinkedHostResolver,
  guardImap,
  guardSmtpCheck,
  guardSmtpSend,
} from './modules/links/linked-host';
import { createMailboxService } from './modules/mailboxes/mailbox.service';
import { createOwnMailboxes } from './modules/mailboxes/own-mailboxes';
import { createMailNotices } from './modules/notifications/mail-notices';
import {
  createOutboundService,
  type OutboundServiceOptions,
  type SmtpSender,
} from './modules/outbound/outbound.service';
import { smtpCheck, smtpSend } from './modules/outbound/smtp-client';
import { createExport } from './modules/platform/export';
import { createEmptyTrash } from './modules/platform/trash';
import { createUsage } from './modules/platform/usage';
import { createPreferencesRoutes } from './modules/preferences/preferences.routes';
import { createPreferencesService } from './modules/preferences/preferences.service';
import { createBackends } from './modules/providers/backends';
import { createEmailProviders } from './modules/providers/email.providers';
import { createMailboxProviders } from './modules/providers/mailbox.providers';
import { createLimitsRoutes } from './modules/settings/limits.routes';
import type { canConnect, smtpGreeting } from './modules/settings/server-checks';
import { createServerSettingsService } from './modules/settings/server-settings.service';
import { createSettings } from './modules/settings-pages';
import { createEmailStore, type EmailStore } from './modules/store/email-store';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Emails in the spam are deleted for good after this long. */
const SPAM_KEEP_DAYS = 30;

export interface MailAppOptions {
  database: MailDatabase;
  config: MailConfig;
  /** Seals passwords and keys in the database (`loadSecretKey`). */
  secrets: SecretBox;
  logger?: Logger;
  /** Replaces the activity reporting to the core (tests). */
  activity?: CoreActivityClient;
  /** Outbound HTTP to the core (tests). */
  fetch?: typeof globalThis.fetch;
  /** Outbound HTTP elsewhere: autoconfig files (tests). */
  webFetch?: typeof globalThis.fetch;
  dns?: DnsResolver;
  store?: EmailStore;
  connectImap?: ImapConnector;
  smtp?: SmtpSender;
  smtpCheck?: typeof smtpCheck;
  canConnect?: typeof canConnect;
  /** What port 25 of the server's name greets with (tests answer it). */
  smtpGreeting?: typeof smtpGreeting;
  mtaStsPolicy?: OutboundServiceOptions['mtaStsPolicy'];
  fetchImage?: typeof fetchRemoteImage;
  /** What a list is asked to unsubscribe with (tests). */
  fetchPublic?: typeof fetchFromPublicWeb;
  /** Receives mail (port from the settings, or this one: 0 in tests). `false`: doesn't (tests). */
  listen?: boolean | { port: number; host?: string };
  /** Runs the background jobs (delivery, checks, scheduled emails). Off in tests. */
  jobs?: boolean;
  now?: () => Date;
}

/** What `@ismou-workspace/app-server` needs to know about the mail app. */
export function mailPlatformConfig(
  config: MailConfig,
  fetch?: typeof globalThis.fetch,
): PlatformConfig {
  return {
    appUrl: config.publicUrl,
    coreUrl: config.coreUrl,
    coreInternalUrl: config.coreInternalUrl,
    manifest: mailManifest,
    icon: appIconSvg('mail', { title: 'Mail' }),
    fetch,
  };
}

/**
 * The host of the app's own address, as the mail server's name: not a local one (`localhost`,
 * an IP address, a name without a dot), which no other server could reach.
 */
export function mailHostOf(publicUrl: string | URL): string | null {
  const host = new URL(publicUrl).hostname.toLowerCase();
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return null;
  return host;
}

/**
 * Composition root of the mail app: its mail server (receiving, sending, the domains' checks),
 * its mailboxes and emails served to the core as a provider, its settings described to the
 * core, and the rest of its API (preferences, pictures).
 */
export async function createMailApp(options: MailAppOptions) {
  const { database, config, secrets, logger, fetch, now } = options;
  const dns = options.dns ?? createSystemDnsResolver();
  const store = options.store ?? createEmailStore(config.storePath);

  const settings = createServerSettingsService({
    database,
    secrets,
    defaultSmtpPort: config.smtpPort,
    defaultHostname: mailHostOf(config.publicUrl),
  });
  await settings.init();
  // Linked mailboxes' servers are named by people: public addresses, or those administrators allow.
  const linkedHost = createLinkedHostResolver({ allowedHosts: () => settings.get().allowedHosts });
  const imapConnector = options.connectImap ?? guardImap(connectImap, linkedHost);
  const webFetch =
    options.webFetch ??
    createGuardedFetch({
      allowedHosts: () => new Set(settings.get().allowedHosts),
      maxResponseBytes: AUTOCONFIG_MAX_BYTES,
    });
  const emails = createEmailRepository(database, store);
  const pool = createImapPool({ connect: imapConnector, logger });

  let activity: CoreActivityClient | undefined = options.activity;
  const reporting: CoreActivityClient = {
    record: (report) => activity?.record(report) ?? Promise.resolve(),
  };
  // What changes outside the provider routes, reported once the platform is made.
  let platformChanges: CoreChangesClient | undefined;
  const changes = createMailChanges(() => platformChanges);

  const mailboxes = createMailboxService({
    database,
    secrets,
    emails,
    domains: () => domains,
    activity: reporting,
    changes,
    onDeleted: (mailboxId) => pool.release(mailboxId),
  });
  const domains = createDomainService({
    database,
    secrets,
    dns,
    settings,
    activity: reporting,
    // Whether its mailboxes may send changed with it.
    onStatusChanged: (domainId) => {
      for (const row of mailboxes.hosted()) if (row.domainId === domainId) changes.mailbox(row);
    },
    logger,
    mailboxCounts: () => mailboxes.countsByDomain(),
    isMailboxOfDomain: (mailboxId, domainId) => mailboxes.find(mailboxId)?.domainId === domainId,
    now,
  });
  const preferences = createPreferencesService(database);
  const unsubscriptions = createUnsubscriptions(database);
  const backends = createBackends({ emails, mailboxes, pool, unsubscriptions, now });
  // Posted by the platform, made further down.
  let notify: (input: NotificationInput) => Promise<unknown> = async () => undefined;
  const notices = createMailNotices({
    appId: mailManifest.id,
    mailboxes,
    send: (input) => notify(input),
  });
  // The platform, made further down, whose core calls invitations are sent and applied with.
  let core: Pick<ReturnType<typeof createPlatform>['core'], 'withToken' | 'asApp'> | undefined;
  const coreOrFail = () => {
    if (!core) throw new Error('The platform is not made yet.');
    return core;
  };
  // Whether the background work runs: what arrives is then applied at once.
  let working = false;
  const invitations = createInvitationQueue({
    appId: mailManifest.id,
    database,
    mailboxes,
    asApp: (path, init) => coreOrFail().asApp(path, init),
    onQueued: () => {
      if (working) queueMicrotask(() => void invitations.run().catch(failed));
    },
    logger,
    now,
  });
  const failed = (error: unknown) => logger?.error({ err: error }, 'Invitations failed');
  const delivery = createDeliveryService({
    emails,
    mailboxes,
    preferences,
    changes,
    onArrival: (mailbox, email) =>
      notices.newEmails(mailbox, [
        { ...email, needsReply: emails.find(email.id)?.needsReply ?? false },
      ]),
    onInvitation: (mailbox, emailId) => invitations.add(mailbox, emailId),
  });
  const outbound = createOutboundService({
    database,
    store,
    dns,
    settings,
    domains,
    notify: (mailboxId, raw) => delivery.notify(mailboxId, raw),
    onDelivery: (emailId, state) => {
      const row = emails.update(emailId, { delivery: state });
      const mailbox = row ? mailboxes.find(row.mailboxId) : undefined;
      if (mailbox) changes.emails(mailbox, 'updated', emailId);
    },
    activity: reporting,
    logger,
    smtp: options.smtp,
    mtaStsPolicy: options.mtaStsPolicy,
    now,
  });
  const dispatch = createDispatch({
    emails,
    mailboxes,
    backends,
    outbound,
    delivery,
    settings,
    canSend: (mailbox) => domains.canSend(mailbox.domainId),
    activity: reporting,
    changes,
    logger,
    smtp: options.smtp ?? guardSmtpSend(smtpSend, linkedHost),
    now,
  });
  const sending = createSendingService({
    emails,
    mailboxes,
    backends,
    dispatch,
    preferences,
    settings,
    unsubscriptions,
    onWaiting: () => waiting.wake(),
    onFailed: (mailbox, email) => notices.sendFailed(mailbox, email),
    activity: reporting,
    changes,
    logger,
    now,
  });
  const waiting = createDueTimer({
    next: () => sending.nextDue(),
    run: () => sending.sendScheduled(),
    logger,
  });
  const imapCheck = createImapCheck({
    mailboxes,
    backends,
    preferences,
    notices: () => notices,
    changes,
    onInvitation: (mailbox, emailId) => invitations.add(mailbox, emailId),
    logger,
    now,
  });
  const unsubscriber = createUnsubscribeService({
    mailboxes,
    backends,
    sending,
    unsubscriptions,
    activity: reporting,
    changes,
    post: options.fetchPublic,
    now,
  });
  const own = createOwnMailboxes({ mailboxes, domains, backends });
  const links = createLinkService({
    mailboxes,
    backends,
    settings,
    connectImap: imapConnector,
    smtpCheck: options.smtpCheck ?? guardSmtpCheck(smtpCheck, linkedHost),
  });
  const inbound = createInboundService({
    settings,
    mailboxes,
    delivery,
    dns,
    logger,
    now,
  });
  const listener = createSmtpListener({
    settings,
    inbound,
    logger,
    ...(typeof options.listen === 'object' ? options.listen : {}),
  });

  const invitationSending = createInvitationSending({
    database,
    mailboxes,
    emails,
    dispatch,
    usable: (row) =>
      row.source === 'hosted'
        ? domains.canSend(row.domainId) && outbound.canSign(row.address)
        : Boolean(row.smtp && row.username && mailboxes.passwordOf(row)),
    withToken: (token, path) => coreOrFail().withToken(token, path, { method: 'GET' }),
    now,
  });

  const platform = createPlatform({
    database,
    config: mailPlatformConfig(config, fetch),
    logger,
    settings: createSettings(
      {
        mailboxes,
        own,
        domains,
        preferences,
        links,
        imapCheck,
        settings,
        outbound,
        activity: reporting,
        changes,
        dns,
        webFetch,
        listener: () => listener.state(),
        canConnect: options.canConnect,
        smtpGreeting: options.smtpGreeting,
        smtpCheck: options.smtpCheck ?? smtpCheck,
      },
      mailManifest.id,
    ),
    accountData: {
      usage: createUsage({ mailboxes, emails }),
      export: createExport({ mailboxes, backends, preferences, logger, now }),
      emptyTrash: createEmptyTrash({ mailboxes, backends, changes, logger }),
    },
    handlers: invitationSending.handlers,
    providers: {
      ...createMailboxProviders({
        appId: mailManifest.id,
        appUrl: config.publicUrl,
        mailboxes,
        domains,
        own,
        preferences,
        backends,
        sending: () => sending,
        imapCheck,
        changes,
      }),
      ...createInvitationProvider({
        appId: mailManifest.id,
        appUrl: config.publicUrl,
        mailboxes,
        emails,
        backends,
        signedBySender: createSenderCheck({ dns, hostname: () => settings.hostname() }),
      }),
      ...createEmailProviders({
        appId: mailManifest.id,
        appUrl: config.publicUrl,
        mailboxes,
        emails,
        backends,
        sending: () => sending,
        outbound,
        preferences,
        unsubscriber: () => unsubscriber,
        changes,
        logger,
      }),
    },
    onAccountDeleted: async (accountId) => {
      for (const row of mailboxes.owned(accountId)) backends.forget(row.id);
      await mailboxes.deleteOwnedBy(accountId);
      mailboxes.forgetViews(accountId);
      domains.deleteOwnedBy(accountId);
      preferences.delete(accountId);
      invitationSending.forget(accountId);
    },
  });
  core = platform.core;
  activity ??= platform.activity;
  notify = (input) => platform.notifications.send(input);
  platformChanges = platform.changes;

  const app = createApiApp({
    publicUrl: config.publicUrl,
    routes: [
      platform.routes,
      createLimitsRoutes({ settings, requirePermissions: platform.requirePermissions }),
      createPreferencesRoutes({
        preferences,
        changes,
        requirePermissions: platform.requirePermissions,
      }),
      createImageRoutes({
        requirePermissions: platform.requirePermissions,
        fetchImage: options.fetchImage,
      }),
    ],
    webClient: config.webRoot
      ? { root: config.webRoot, serverPrefixes: ['/api/', '/.well-known/'] }
      : undefined,
    logger,
  });

  let stopJobs: (() => void) | undefined;

  /**
   * The queue's old items, the trash once its owner's days passed, and the spam after 30. Run
   * hourly: a daily timer would never fire on a server restarted each night.
   */
  async function cleanUp() {
    outbound.purge();
    const at = (now?.() ?? new Date()).getTime();
    const shortest = Math.min(...MAIL_TRASH_DAYS, SPAM_KEEP_DAYS);
    const due = emails
      .trashedBefore(new Date(at - shortest * DAY_MS))
      .filter(({ ownerId, role, trashedAt }) => {
        const days = role === 'trash' ? preferences.get(ownerId).trashDays : SPAM_KEEP_DAYS;
        return days !== null && trashedAt !== null && at - trashedAt.getTime() > days * DAY_MS;
      });
    for (const mailboxId of await emails.delete(due.map(({ id }) => id))) {
      const mailbox = mailboxes.find(mailboxId);
      if (mailbox) changes.emails(mailbox, 'deleted');
    }
  }

  return {
    app,
    /** The services, for tests. */
    services: {
      settings,
      domains,
      mailboxes,
      emails,
      delivery,
      inbound,
      outbound,
      sending,
      preferences,
      backends,
      imapCheck,
      listener,
      invitations,
    },
    /** The hourly cleanup, run now (tests). */
    cleanUp,
    /** Starts receiving mail and the background work. */
    async start() {
      if (options.listen !== false) await listener.start();
      if (options.jobs !== false) {
        working = true;
        stopJobs = startJobs(
          [
            { name: 'deliveries', everyMs: 30_000, run: () => outbound.kick() },
            { name: 'scheduled emails', everyMs: 30_000, run: () => sending.sendScheduled() },
            { name: 'linked mailboxes', everyMs: 5 * MINUTE_MS, run: () => imapCheck.checkDue() },
            { name: 'invitations', everyMs: 30_000, run: () => invitations.run() },
            { name: 'domain checks', everyMs: 5 * MINUTE_MS, run: () => domains.checkDue() },
            {
              name: 'cleanup',
              everyMs: 60 * MINUTE_MS,
              run: () => cleanUp(),
            },
          ],
          logger,
        );
        waiting.start();
        void outbound.kick();
      }
    },
    /** Stops receiving and the background work (the server stops). */
    async close() {
      working = false;
      stopJobs?.();
      waiting.stop();
      pool.closeAll();
      await listener.close();
      await outbound.idle();
    },
  };
}

export type MailApp = Awaited<ReturnType<typeof createMailApp>>;
