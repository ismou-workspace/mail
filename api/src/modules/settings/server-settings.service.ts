import type {
  MailServerSettings,
  MailServerSettingsInput,
} from '@ismou-workspace/mail-contracts/api';
import type { SecretBox } from '@ismou-workspace/server-kit';
import { eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { MailDatabase } from '../../database/mail-database';
import {
  certificateProblem,
  describeCertificate,
  type ServerCertificate,
  selfSignedCertificate,
} from './certificate';
import { SERVER_SETTINGS_ID, serverSettings } from './server-settings.entity';

const SECRET_HINT_LENGTH = 4;
/** The name a server without one yet uses (its self-signed certificate's, its EHLO's). */
const UNNAMED_HOST = 'localhost';

export const DEFAULT_MAX_MESSAGE_BYTES = 35 * 1024 * 1024;
export const DEFAULT_DAILY_RECIPIENT_LIMIT = 500;
/** Asked about each sender by default: free for small servers, refusing no public resolver. */
export const DEFAULT_BLOCKLISTS = ['bl.spamcop.net'];

/** The server's settings, its secrets opened. */
export interface ServerSettings {
  hostname: string | null;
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
  maxMessageBytes: number;
  dailyRecipientLimit: number;
  blocklists: string[];
  spamhausKey: string | null;
  rspamdUrl: string | null;
  clamdAddress: string | null;
  certificateSource: 'self-signed' | 'custom';
  certificate: ServerCertificate;
  updatedAt: Date | null;
}

export interface ServerSettingsServiceOptions {
  database: MailDatabase;
  secrets: SecretBox;
  /** The port mail is received on until an administrator sets one. */
  defaultSmtpPort: number;
}

const hintOf = (secret: string | null) => (secret ? secret.slice(-SECRET_HINT_LENGTH) : null);

/**
 * The mail server's settings, set by administrators: its name, how it sends, what it checks of
 * what arrives, its certificate. Listeners (the SMTP server) learn of each change.
 */
export function createServerSettingsService({
  database,
  secrets,
  defaultSmtpPort,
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
      hostname: row.hostname,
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
      ipv4Only: row.ipv4Only,
      accountDomains: row.accountDomains,
      smtpPort: row.smtpPort,
      maxMessageBytes: row.maxMessageBytes,
      dailyRecipientLimit: row.dailyRecipientLimit,
      blocklists: row.blocklists,
      spamhausKey: open(row.spamhausKey),
      rspamdUrl: row.rspamdUrl,
      clamdAddress: row.clamdAddress,
      certificateSource: row.certificateSource,
      certificate: { certificate: row.certificate, key: open(row.certificateKey) ?? '' },
      updatedAt: row.updatedAt,
    };
  }

  function save(settings: ServerSettings) {
    const values = {
      hostname: settings.hostname,
      outbound: settings.outbound,
      relayHost: settings.relay?.host ?? null,
      relayPort: settings.relay?.port ?? null,
      relaySecurity: settings.relay?.security ?? null,
      relayUsername: settings.relay?.username ?? null,
      relayPassword: seal(settings.relay?.password ?? null),
      ipv4Only: settings.ipv4Only,
      accountDomains: settings.accountDomains,
      smtpPort: settings.smtpPort,
      maxMessageBytes: settings.maxMessageBytes,
      dailyRecipientLimit: settings.dailyRecipientLimit,
      blocklists: settings.blocklists,
      spamhausKey: seal(settings.spamhausKey),
      rspamdUrl: settings.rspamdUrl,
      clamdAddress: settings.clamdAddress,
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
      if (existing?.certificate.key) {
        cached = existing;
        return existing;
      }
      // A key this secret key can't open (a lost key file): a new certificate replaces it.
      const settings: ServerSettings = existing
        ? {
            ...existing,
            certificateSource: 'self-signed',
            certificate: await selfSignedCertificate(existing.hostname ?? UNNAMED_HOST),
          }
        : {
            hostname: null,
            outbound: 'direct',
            relay: null,
            ipv4Only: true,
            accountDomains: true,
            smtpPort: defaultSmtpPort,
            maxMessageBytes: DEFAULT_MAX_MESSAGE_BYTES,
            dailyRecipientLimit: DEFAULT_DAILY_RECIPIENT_LIMIT,
            blocklists: DEFAULT_BLOCKLISTS,
            spamhausKey: null,
            rspamdUrl: null,
            clamdAddress: null,
            certificateSource: 'self-signed',
            certificate: await selfSignedCertificate(UNNAMED_HOST),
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

    /** The name the server goes by (its EHLO, its `Message-ID`s) until one is set. */
    hostname(): string {
      return this.get().hostname ?? UNNAMED_HOST;
    },

    view(listener: { listening: boolean; error: string | null }): MailServerSettings {
      const settings = this.get();
      const certificate = describeCertificate(settings.certificate.certificate);
      return {
        hostname: settings.hostname,
        outbound: settings.outbound,
        relay: settings.relay
          ? {
              host: settings.relay.host,
              port: settings.relay.port,
              security: settings.relay.security,
              username: settings.relay.username,
              passwordHint: hintOf(settings.relay.password),
            }
          : null,
        ipv4Only: settings.ipv4Only,
        accountDomains: settings.accountDomains,
        smtpPort: settings.smtpPort,
        listening: listener.listening,
        listenError: listener.error,
        maxMessageBytes: settings.maxMessageBytes,
        dailyRecipientLimit: settings.dailyRecipientLimit,
        blocklists: settings.blocklists,
        spamhausKeyHint: hintOf(settings.spamhausKey),
        rspamdUrl: settings.rspamdUrl,
        clamdAddress: settings.clamdAddress,
        certificate: {
          source: settings.certificateSource,
          subject: certificate.subject,
          expiresAt: certificate.expiresAt.toISOString(),
        },
        updatedAt: settings.updatedAt?.toISOString() ?? null,
      };
    },

    async update(input: MailServerSettingsInput & { smtpPort: number }): Promise<ServerSettings> {
      const current = this.get();
      if (input.outbound === 'relay' && !input.relay) {
        throw new HTTPException(400, { message: 'Sending through a relay needs the relay.' });
      }
      let certificateSource = current.certificateSource;
      let certificate = current.certificate;
      if (input.certificate) {
        const problem = certificateProblem(input.certificate);
        if (problem) throw new HTTPException(400, { message: problem });
        certificateSource = 'custom';
        certificate = input.certificate;
      } else if (
        input.certificate === null ||
        (certificateSource === 'self-signed' && input.hostname !== current.hostname)
      ) {
        certificateSource = 'self-signed';
        certificate = await selfSignedCertificate(input.hostname ?? UNNAMED_HOST);
      }
      const relay = input.relay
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
      const settings: ServerSettings = {
        hostname: input.hostname,
        outbound: input.outbound,
        relay,
        ipv4Only: input.ipv4Only,
        accountDomains: input.accountDomains,
        smtpPort: input.smtpPort,
        maxMessageBytes: input.maxMessageBytes,
        dailyRecipientLimit: input.dailyRecipientLimit,
        blocklists: [...new Set(input.blocklists)],
        spamhausKey: input.spamhausKey === undefined ? current.spamhausKey : input.spamhausKey,
        rspamdUrl: input.rspamdUrl,
        clamdAddress: input.clamdAddress,
        certificateSource,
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
