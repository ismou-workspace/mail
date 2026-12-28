import type { MailServerEndpoint } from '@ismou-workspace/mail-contracts/api';
import type { SecretBox } from '@ismou-workspace/server-kit';
import { eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { MailDatabase } from '../../database/mail-database';
import { describeCertificate, type ServerCertificate, selfSignedCertificate } from './certificate';
import type { MailServerChecks } from './server-checks';
import { SERVER_SETTINGS_ID, serverSettings } from './server-settings.entity';

/** The name a server without one yet uses (its self-signed certificate's, its EHLO's). */
const UNNAMED_HOST = 'localhost';

export const DEFAULT_MAX_EMAIL_BYTES = 35 * 1024 * 1024;
export const DEFAULT_DAILY_RECIPIENT_LIMIT = 500;
/** Asked about each sender by default: free for small servers, refusing no public resolver. */
export const DEFAULT_BLOCKLISTS = ['bl.spamcop.net'];

/** The server's settings, its secrets opened. */
export interface ServerSettings {
  /** The name it goes by: the one set, or the host of the app's own address. */
  hostname: string | null;
  /** An administrator set it (rather than the app's own address). */
  hostnameSet: boolean;
  outbound: 'direct' | 'relay';
  relay: {
    host: string;
    port: number;
    security: 'tls' | 'starttls' | 'none';
    username: string | null;
    password: string | null;
  } | null;
  ipv4Only: boolean;
  accountDomains: boolean;
  smtpPort: number;
  maxEmailBytes: number;
  dailyRecipientLimit: number;
  blocklists: string[];
  allowedHosts: string[];
  certificateSource: 'self-signed' | 'custom';
  certificate: ServerCertificate;
  updatedAt: Date | null;
}

/** A change to the settings: what it leaves out stays as it is. */
export interface ServerSettingsChange {
  /** `null`: the host of the app's own address. */
  hostname?: string | null;
  outbound?: 'direct' | 'relay';
  /** Its password kept when left out. */
  relay?: (MailServerEndpoint & { username: string | null; password?: string }) | null;
  accountDomains?: boolean;
  maxEmailBytes?: number;
  dailyRecipientLimit?: number;
  allowedHosts?: string[];
}

export interface ServerSettingsServiceOptions {
  database: MailDatabase;
  secrets: SecretBox;
  /** The port mail is received on, as deployed. */
  defaultSmtpPort: number;
  /** The host of the app's own address, its name until an administrator sets another. */
  defaultHostname?: string | null;
}

/**
 * The mail server's settings, set by administrators: how it sends, who sets up domains, its
 * limits and filters, and its name when the app's own address can't receive mail. Its port and
 * its certificate are its own. Listeners (the SMTP server) learn of each change.
 */
export function createServerSettingsService({
  database,
  secrets,
  defaultSmtpPort,
  defaultHostname = null,
}: ServerSettingsServiceOptions) {
  const listeners = new Set<(settings: ServerSettings) => void>();
  let cached: ServerSettings | undefined;

  const open = (sealed: string | null) => (sealed ? (secrets.open(sealed) ?? null) : null);
  const seal = (secret: string | null) => (secret ? secrets.seal(secret) : null);

  function load(): ServerSettings | undefined {
    const row = database
      .select()
      .from(serverSettings)
      .where(eq(serverSettings.id, SERVER_SETTINGS_ID))
      .get();
    if (!row) return undefined;
    return {
      hostname: row.hostname ?? defaultHostname,
      hostnameSet: row.hostname !== null,
      outbound: row.outbound,
      relay:
        row.relayHost && row.relayPort && row.relaySecurity
          ? {
              host: row.relayHost,
              port: row.relayPort,
              security: row.relaySecurity,
              username: row.relayUsername,
              password: open(row.relayPassword),
            }
          : null,
      // IPv4 only: every mail server takes it, and Gmail refuses IPv6 senders without reverse DNS.
      ipv4Only: true,
      accountDomains: row.accountDomains,
      // As deployed: the host maps port 25 to it.
      smtpPort: defaultSmtpPort,
      maxEmailBytes: row.maxEmailBytes,
      dailyRecipientLimit: row.dailyRecipientLimit,
      blocklists: row.blocklists,
      allowedHosts: row.allowedHosts,
      certificateSource: row.certificateSource,
      certificate: { certificate: row.certificate, key: open(row.certificateKey) ?? '' },
      updatedAt: row.updatedAt,
    };
  }

  function save(settings: ServerSettings) {
    const values = {
      hostname: settings.hostnameSet ? settings.hostname : null,
      outbound: settings.outbound,
      relayHost: settings.relay?.host ?? null,
      relayPort: settings.relay?.port ?? null,
      relaySecurity: settings.relay?.security ?? null,
      relayUsername: settings.relay?.username ?? null,
      relayPassword: seal(settings.relay?.password ?? null),
      ipv4Only: settings.ipv4Only,
      accountDomains: settings.accountDomains,
      smtpPort: settings.smtpPort,
      maxEmailBytes: settings.maxEmailBytes,
      dailyRecipientLimit: settings.dailyRecipientLimit,
      blocklists: settings.blocklists,
      allowedHosts: settings.allowedHosts,
      certificateSource: settings.certificateSource,
      certificate: settings.certificate.certificate,
      certificateKey: secrets.seal(settings.certificate.key),
      updatedAt: settings.updatedAt,
    };
    database
      .insert(serverSettings)
      .values({ id: SERVER_SETTINGS_ID, ...values })
      .onConflictDoUpdate({ target: serverSettings.id, set: values })
      .run();
    cached = settings;
  }

  return {
    /** Writes the first settings (a certificate of its own) when there are none yet. */
    async init(): Promise<ServerSettings> {
      const existing = load();
      const name = existing?.hostname ?? UNNAMED_HOST;
      // Its own certificate names it: made again when its name changed (the app's address).
      const stale =
        existing?.certificateSource === 'self-signed' &&
        describeCertificate(existing.certificate.certificate).subject !== `CN=${name}`;
      if (existing?.certificate.key && !stale) {
        cached = existing;
        return existing;
      }
      // A key this secret key can't open (a lost key file): a new certificate replaces it.
      const settings: ServerSettings = existing
        ? {
            ...existing,
            certificateSource: 'self-signed',
            certificate: await selfSignedCertificate(name),
          }
        : {
            hostname: defaultHostname,
            hostnameSet: false,
            outbound: 'direct',
            relay: null,
            ipv4Only: true,
            accountDomains: true,
            smtpPort: defaultSmtpPort,
            maxEmailBytes: DEFAULT_MAX_EMAIL_BYTES,
            dailyRecipientLimit: DEFAULT_DAILY_RECIPIENT_LIMIT,
            blocklists: DEFAULT_BLOCKLISTS,
            allowedHosts: [],
            certificateSource: 'self-signed',
            certificate: await selfSignedCertificate(defaultHostname ?? UNNAMED_HOST),
            updatedAt: null,
          };
      save(settings);
      return settings;
    },

    get(): ServerSettings {
      const settings = cached ?? load();
      if (!settings) throw new Error('The mail server settings are not initialized.');
      cached = settings;
      return settings;
    },

    /** The last result of the server's checks, if they ran. */
    storedChecks(): MailServerChecks | null {
      return (
        database
          .select({ checks: serverSettings.checks })
          .from(serverSettings)
          .where(eq(serverSettings.id, SERVER_SETTINGS_ID))
          .get()?.checks ?? null
      );
    },

    saveChecks(checks: MailServerChecks): void {
      database
        .update(serverSettings)
        .set({ checks })
        .where(eq(serverSettings.id, SERVER_SETTINGS_ID))
        .run();
    },

    /** The name the server goes by (its EHLO, its `Message-ID`s) until one is set. */
    hostname(): string {
      return this.get().hostname ?? UNNAMED_HOST;
    },

    /** A change: what it leaves out stays as it is. */
    async update(input: ServerSettingsChange): Promise<ServerSettings> {
      const current = this.get();
      const outbound = input.outbound ?? current.outbound;
      const hostnameSet =
        input.hostname === undefined ? current.hostnameSet : input.hostname !== null;
      const hostname =
        input.hostname === undefined ? current.hostname : (input.hostname ?? defaultHostname);
      const relay =
        input.relay === undefined
          ? current.relay
          : input.relay
            ? {
                host: input.relay.host,
                port: input.relay.port,
                security: input.relay.security,
                username: input.relay.username,
                password:
                  input.relay.password ??
                  (current.relay?.host === input.relay.host ? current.relay.password : null),
              }
            : null;
      if (outbound === 'relay' && !relay) {
        throw new HTTPException(400, { message: 'Sending through a relay needs the relay.' });
      }
      // Its own certificate follows its name; one set by hand stays.
      const certificate =
        current.certificateSource === 'self-signed' && hostname !== current.hostname
          ? await selfSignedCertificate(hostname ?? UNNAMED_HOST)
          : current.certificate;
      const settings: ServerSettings = {
        ...current,
        allowedHosts: input.allowedHosts ?? current.allowedHosts,
        hostname,
        hostnameSet,
        outbound,
        relay,
        accountDomains: input.accountDomains ?? current.accountDomains,
        maxEmailBytes: input.maxEmailBytes ?? current.maxEmailBytes,
        dailyRecipientLimit: input.dailyRecipientLimit ?? current.dailyRecipientLimit,
        certificate,
        updatedAt: new Date(),
      };
      save(settings);
      for (const listener of listeners) listener(settings);
      return settings;
    },

    /** Called after each change. */
    onChange(listener: (settings: ServerSettings) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type ServerSettingsService = ReturnType<typeof createServerSettingsService>;
