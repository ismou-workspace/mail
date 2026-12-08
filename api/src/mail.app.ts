import {
  type CoreActivityClient,
  type CoreChangesClient,
  createPlatform,
  type PlatformConfig,
} from '@ismou-workspace/app-server';
import { createApiApp, type Logger, type SecretBox } from '@ismou-workspace/server-kit';
import { appFaviconSvg } from '@ismou-workspace/ui/brand';
import type { MailDatabase } from './database/mail-database';
import type { MailConfig } from './mail.config';
import { mailManifest } from './mail.manifest';
import { createMailChanges } from './modules/changes/mail-changes';
import { createSystemDnsResolver, type DnsResolver } from './modules/dns/dns-resolver';
import { createDomainRoutes } from './modules/domains/domain.routes';
import { createDomainService } from './modules/domains/domain.service';
import { createEmailRepository } from './modules/emails/email.repository';
import { createSendingService } from './modules/emails/sending.service';
import { createImageRoutes } from './modules/images/image.routes';
import type { fetchRemoteImage } from './modules/images/remote-image';
import { connectImap, createImapPool, type ImapConnector } from './modules/imap/imap-pool';
import { createDeliveryService } from './modules/inbound/delivery.service';
import { createInboundService } from './modules/inbound/inbound.service';
import { createSmtpListener } from './modules/inbound/smtp-listener';
import { startJobs } from './modules/jobs/scheduler';
import { createLinkRoutes } from './modules/links/link.routes';
import { createHostedMailboxRoutes } from './modules/mailboxes/hosted-mailbox.routes';
import { createMailboxService } from './modules/mailboxes/mailbox.service';
import {
  createOutboundService,
  type OutboundServiceOptions,
  type SmtpSender,
} from './modules/outbound/outbound.service';
import { createQueueRoutes } from './modules/outbound/queue.routes';
import type { smtpCheck } from './modules/outbound/smtp-client';
import { createAccountRoutes } from './modules/preferences/account.routes';
import { createPreferencesService } from './modules/preferences/preferences.service';
import { createBackends } from './modules/providers/backends';
import { createEmailProviders } from './modules/providers/email.providers';
import { createMailboxProviders } from './modules/providers/mailbox.providers';
import { createServerRoutes } from './modules/settings/server.routes';
import type { canConnect, smtpGreeting } from './modules/settings/server-checks';
import { createServerSettingsService } from './modules/settings/server-settings.service';
import { createEmailStore, type EmailStore } from './modules/store/email-store';

const MINUTE_MS = 60 * 1000;
/** Emails in the trash or the spam are deleted for good after this long. */
const TRASH_KEEP_MS = 30 * 24 * 60 * MINUTE_MS;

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
    icon: appFaviconSvg('mail'),
    fetch,
  };
}

/**
 * Composition root of the mail app: its mail server (receiving, sending, the domains' checks),
 * its mailboxes and emails served to the core as a provider, and the rest of its API (the
 * server's settings, domains, hosted mailboxes, the queue, links, preferences, pictures).
 */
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

export async function createMailApp(options: MailAppOptions) {
  const { database, config, secrets, logger, fetch, now } = options;
  const dns = options.dns ?? createSystemDnsResolver();
  const store = options.store ?? createEmailStore(config.storePath);
  const imapConnector = options.connectImap ?? connectImap;

  const settings = createServerSettingsService({
    database,
    secrets,
    defaultSmtpPort: config.smtpPort,
    defaultHostname: mailHostOf(config.publicUrl),
  });
  await settings.init();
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
    changes,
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
  const backends = createBackends({ emails, mailboxes, pool });
  const delivery = createDeliveryService({ emails, mailboxes, preferences, changes });
  const outbound = createOutboundService({
    database,
    store,
    dns,
    settings,
    domains,
    notify: (mailboxId, raw) => delivery.notify(mailboxId, raw),
    activity: reporting,
    logger,
    smtp: options.smtp,
    mtaStsPolicy: options.mtaStsPolicy,
    now,
  });
  const sending = createSendingService({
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
    smtp: options.smtp,
    now,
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

  const platform = createPlatform({
    database,
    config: mailPlatformConfig(config, fetch),
    logger,
    providers: {
      ...createMailboxProviders({
        appId: mailManifest.id,
        appUrl: config.publicUrl,
        mailboxes,
        domains,
        backends,
        sending: () => sending,
        changes,
      }),
      ...createEmailProviders({
        appId: mailManifest.id,
        appUrl: config.publicUrl,
        mailboxes,
        emails,
        backends,
        sending: () => sending,
        changes,
        logger,
      }),
    },
    onAccountDeleted: async (accountId) => {
      for (const row of mailboxes.owned(accountId)) backends.forget(row.id);
      await mailboxes.deleteOwnedBy(accountId);
      domains.deleteOwnedBy(accountId);
      preferences.delete(accountId);
    },
  });
  activity ??= platform.activity;
  platformChanges = platform.changes;

  const listenerState = () => listener.state();
  const hostingReady = () => settings.get().hostname !== null && listenerState().listening;
  // A domain can be set up once the server has its name (its MX); the listener may come later.
  const accountDomains = () => settings.get().hostname !== null && settings.get().accountDomains;
  const app = createApiApp({
    publicUrl: config.publicUrl,
    routes: [
      platform.routes,
      createAccountRoutes({
        preferences,
        domains,
        hostingReady,
        accountDomains,
        changes,
        requirePermissions: platform.requirePermissions,
      }),
      createServerRoutes({
        settings,
        dns,
        listener: listenerState,
        changes,
        requireAdministrator: platform.requireAdministrator,
        canConnect: options.canConnect,
        smtpGreeting: options.smtpGreeting,
        smtpCheck: options.smtpCheck,
      }),
      createDomainRoutes({
        domains,
        accountDomains,
        requirePermissions: platform.requirePermissions,
      }),
      createHostedMailboxRoutes({
        mailboxes,
        domains,
        forget: (mailboxId) => backends.forget(mailboxId),
        changes,
        requireAdministrator: platform.requireAdministrator,
      }),
      createQueueRoutes({ outbound, changes, requireAdministrator: platform.requireAdministrator }),
      createLinkRoutes({
        mailboxes,
        backends,
        settings,
        dns,
        requirePermissions: platform.requirePermissions,
        connectImap: imapConnector,
        smtpCheck: options.smtpCheck,
        fetch: options.webFetch,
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

  /** The queue's old items, and the emails kept long enough in the trash or the spam. */
  async function cleanUp() {
    outbound.purge();
    const before = new Date((now?.() ?? new Date()).getTime() - TRASH_KEEP_MS);
    for (const mailboxId of await emails.delete(emails.trashedBefore(before))) {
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
      listener,
    },
    /** The hourly cleanup, run now (tests). */
    cleanUp,
    /** Starts receiving mail and the background work. */
    async start() {
      if (options.listen !== false) await listener.start();
      if (options.jobs !== false) {
        stopJobs = startJobs(
          [
            { name: 'deliveries', everyMs: 30_000, run: () => outbound.kick() },
            { name: 'scheduled emails', everyMs: 30_000, run: () => sending.sendScheduled() },
            { name: 'domain checks', everyMs: 5 * MINUTE_MS, run: () => domains.checkDue() },
            {
              name: 'cleanup',
              everyMs: 60 * MINUTE_MS,
              run: () => cleanUp(),
            },
          ],
          logger,
        );
        void outbound.kick();
      }
    },
    /** Stops receiving and the background work (the server stops). */
    async close() {
      stopJobs?.();
      pool.closeAll();
      await listener.close();
      await outbound.idle();
    },
  };
}

export type MailApp = Awaited<ReturnType<typeof createMailApp>>;
