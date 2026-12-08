import { z } from 'zod';

/*
 * The mail app's own API: what isn't an entity. Its server (the mail server, the domains, the
 * accounts' links to outside mailboxes, their preferences) and the administration of the
 * mailboxes it hosts. Mailboxes and messages themselves are entities, through the core.
 */

export const MAIL_API_PATHS = {
  /** GET → `MailCapabilities`: what the signed-in account may do here. */
  capabilities: '/api/mail/capabilities',
  /** GET, PUT (`MailServerSettingsInput`) → `MailServerSettings`. Administrators. */
  server: '/api/mail/server',
  /** POST → `MailServerChecks`: the server's checks, run now. Administrators. */
  serverChecks: '/api/mail/server/checks',
  /**
   * GET → `MailDomainList`: the account's own domains (administrators: every one). POST
   * (`MailDomainCreation`) → `MailDomain`: a domain of the account's own, or the platform's.
   */
  domains: '/api/mail/domains',
  /** GET, PATCH (`MailDomainChange`) → `MailDomain`; DELETE → 204. Its owner, administrators. */
  domain: '/api/mail/domains/:domainId',
  /** POST → `MailDomain`: its DNS records, checked now (at most every few seconds). */
  domainCheck: '/api/mail/domains/:domainId/check',
  /** POST → `MailDomain`: a new DKIM key to publish (the old one signs until it is). */
  domainRotateKey: '/api/mail/domains/:domainId/rotate-key',
  /** GET → `MailHostedMailboxList`; POST (`MailHostedMailboxCreation`). Administrators. */
  hostedMailboxes: '/api/mail/hosted-mailboxes',
  /** PATCH (`MailHostedMailboxChange`) → `MailHostedMailbox`; DELETE → 204. Administrators. */
  hostedMailbox: '/api/mail/hosted-mailboxes/:mailboxId',
  /** GET → `MailQueue`: what waits to be delivered, or failed. Administrators. */
  queue: '/api/mail/queue',
  /** POST → 204: tries again now. DELETE → 204: gives up (the sender gets a bounce). */
  queueItem: '/api/mail/queue/:itemId',
  /** GET → `MailLinkList`: the account's mailboxes linked over IMAP; POST (`MailLinkInput`). */
  links: '/api/mail/links',
  /** PUT (`MailLinkInput`, its password optional) → `MailLink`; DELETE → 204. */
  link: '/api/mail/links/:linkId',
  /** POST (`MailLinkDiscoveryRequest`) → `MailLinkDiscovery`: an address's servers, guessed. */
  linkDiscovery: '/api/mail/links/discovery',
  /** POST (`MailLinkInput`) → `MailLinkTest`: signs in to both servers, keeps nothing. */
  linkTest: '/api/mail/links/test',
  /** GET, PUT (`MailPreferencesInput`) → `MailPreferences`: the signed-in account's. */
  preferences: '/api/mail/preferences',
  /** GET `?url=` → a remote picture of a message, fetched by the server (the reader's IP hidden). */
  image: '/api/mail/image',
} as const;

/** The web client's pages of a mailbox and of an email (each entity's `url`), any provider's. */
export const MAIL_PAGE_PATHS = {
  mailbox: '/mailboxes/:providerId/:ownerId/:mailboxId',
  email: '/emails/:providerId/:ownerId/:emailId',
} as const;

const HostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(253)
  .regex(/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/, {
    message: 'A host name, such as mail.example.com.',
  });

/** How a secret shows once saved: never itself, its last characters only. */
const SecretHintSchema = z.string().nullable();

// Capabilities ------------------------------------------------------------------------------------

export const MailCapabilitiesSchema = z.object({
  /** The account administers the platform's apps: the server, domains and mailboxes. */
  administrator: z.boolean(),
  /** Mail on the platform's domains works: a host name set and the listener up. */
  hostingReady: z.boolean(),
  /** Verified domains the account may create an address on itself (its own among them). */
  domains: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The account may add domains of its own (hosting ready, and administrators allow it). */
  ownDomains: z.boolean(),
});

export type MailCapabilities = z.infer<typeof MailCapabilitiesSchema>;

// The mail server ---------------------------------------------------------------------------------

export const MAIL_TLS_MODES = ['tls', 'starttls', 'none'] as const;

export type MailTlsMode = (typeof MAIL_TLS_MODES)[number];

export const MailRelaySchema = z.object({
  host: HostnameSchema,
  port: z.number().int().min(1).max(65_535),
  security: z.enum(MAIL_TLS_MODES),
  username: z.string().max(320).nullable(),
});

export const MailServerSettingsSchema = z.object({
  /** The server's name: the domains' MX, its EHLO, its reverse DNS, its certificate. */
  hostname: z.string().nullable(),
  /** `direct`: to each recipient's server (port 25 open, reverse DNS); `relay`: a smarthost. */
  outbound: z.enum(['direct', 'relay']),
  relay: MailRelaySchema.extend({ passwordHint: SecretHintSchema }).nullable(),
  /** Sends over IPv4 only: IPv6 senders without reverse DNS are refused by Gmail. */
  ipv4Only: z.boolean(),
  /** Every account may add domains of its own, and addresses on them. */
  accountDomains: z.boolean(),
  /** The port the server receives mail on (the host maps port 25 to it). */
  smtpPort: z.number().int(),
  /** Whether it listens now, and why not. */
  listening: z.boolean(),
  listenError: z.string().nullable(),
  maxMessageBytes: z.number().int(),
  /** Recipients each mailbox may send to a day (a stolen account sends no flood). */
  dailyRecipientLimit: z.number().int(),
  /** DNS blocklists asked about each sender (Spamhaus refuses public resolvers: a DQS key). */
  blocklists: z.array(z.string()),
  spamhausKeyHint: SecretHintSchema,
  /** An rspamd to score what arrives (its HTTP address), or none. */
  rspamdUrl: z.string().nullable(),
  /** A clamd to scan what arrives (`host:port`), or none. */
  clamdAddress: z.string().nullable(),
  /** The certificate it offers with STARTTLS: one it made itself, or one set here. */
  certificate: z.object({
    source: z.enum(['self-signed', 'custom']),
    subject: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
});

export type MailServerSettings = z.infer<typeof MailServerSettingsSchema>;

export const MailServerSettingsInputSchema = z.object({
  hostname: HostnameSchema.nullable(),
  outbound: z.enum(['direct', 'relay']),
  /** Its password kept when left out. */
  relay: MailRelaySchema.extend({ password: z.string().max(1000).optional() }).nullable(),
  ipv4Only: z.boolean(),
  accountDomains: z.boolean(),
  smtpPort: z.number().int().min(1).max(65_535),
  maxMessageBytes: z
    .number()
    .int()
    .min(1024 * 1024)
    .max(35 * 1024 * 1024),
  dailyRecipientLimit: z.number().int().min(1).max(100_000),
  blocklists: z.array(HostnameSchema).max(10),
  /** Kept when left out; `null` removes it. */
  spamhausKey: z.string().max(200).nullable().optional(),
  rspamdUrl: z.url({ protocol: /^https?$/ }).nullable(),
  clamdAddress: z
    .string()
    .regex(/^[^\s:]+:\d{1,5}$/, { message: 'host:port' })
    .nullable(),
  /** A certificate and its key (PEM) to offer; `null` goes back to a self-signed one. */
  certificate: z
    .object({ certificate: z.string().min(1).max(100_000), key: z.string().min(1).max(100_000) })
    .nullable()
    .optional(),
});

export type MailServerSettingsInput = z.input<typeof MailServerSettingsInputSchema>;

export const MAIL_CHECK_STATUSES = ['ok', 'warning', 'error', 'skipped'] as const;

export type MailCheckStatus = (typeof MAIL_CHECK_STATUSES)[number];

export const MAIL_SERVER_CHECKS = [
  /** The host name resolves (A, maybe AAAA). */
  'hostname',
  /** Each sending address's reverse DNS names the host, which resolves back to it. */
  'reverse-dns',
  /** Port 25 out is open (direct): a recipient's server answers. */
  'outbound-port',
  /** The relay takes the server's login (relay). */
  'relay',
  /** The server listens for mail. */
  'listener',
  /** The sending addresses are on no blocklist. */
  'blocklists',
] as const;

export const MailServerChecksSchema = z.object({
  addresses: z.object({ ipv4: z.array(z.string()), ipv6: z.array(z.string()) }),
  checks: z.array(
    z.object({
      id: z.enum(MAIL_SERVER_CHECKS),
      status: z.enum(MAIL_CHECK_STATUSES),
      /** What was found, and what to do when it fails. */
      message: z.string(),
    }),
  ),
  checkedAt: z.iso.datetime({ offset: true }),
});

export type MailServerChecks = z.infer<typeof MailServerChecksSchema>;

// Domains -----------------------------------------------------------------------------------------

/** `pending` until every required record checks; `degraded` once a later check fails. */
export const MAIL_DOMAIN_STATUSES = ['pending', 'verified', 'degraded'] as const;

export type MailDomainStatus = (typeof MAIL_DOMAIN_STATUSES)[number];

/** Who creates addresses on a domain: administrators only, or every account its own. */
export const MAIL_ADDRESS_POLICIES = ['administrators', 'everyone'] as const;

export type MailAddressPolicy = (typeof MAIL_ADDRESS_POLICIES)[number];

export const MAIL_DNS_RECORD_KINDS = [
  'mx',
  'spf',
  'dkim',
  'dmarc',
  'reverse-dns',
  'blocklist',
  'mta-sts',
  'tls-rpt',
] as const;

export type MailDnsRecordKind = (typeof MAIL_DNS_RECORD_KINDS)[number];

export const MailDnsRecordSchema = z.object({
  kind: z.enum(MAIL_DNS_RECORD_KINDS),
  /** Required for the domain to be verified; the others are advice. */
  required: z.boolean(),
  /** The record to publish: its type, its full name, its value (and an MX's priority). */
  type: z.enum(['MX', 'TXT', 'PTR', 'CNAME', 'A']),
  name: z.string(),
  value: z.string(),
  priority: z.number().int().nullable(),
  status: z.enum(MAIL_CHECK_STATUSES),
  /** What the DNS answers now, as found. */
  found: z.array(z.string()),
  /** Why it fails, or what to know. */
  message: z.string().nullable(),
});

export type MailDnsRecord = z.infer<typeof MailDnsRecordSchema>;

/** Where a domain's DNS is managed, as its name servers tell: to set its records there. */
export const MailDnsHostSchema = z.object({
  name: z.string(),
  /** Its page managing DNS records, when it has one page for every domain. */
  url: z.url().nullable(),
});

export type MailDnsHost = z.infer<typeof MailDnsHostSchema>;

export const MailDomainSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The account it belongs to; `null`: the platform's, its addresses per `addressPolicy`. */
  ownerId: z.string().nullable(),
  /** The zone its records go in (`example.co.uk` for `mail.example.co.uk`). */
  zone: z.string(),
  /** Where its DNS is managed, when its name servers are known ones. */
  dnsHost: MailDnsHostSchema.nullable(),
  status: z.enum(MAIL_DOMAIN_STATUSES),
  addressPolicy: z.enum(MAIL_ADDRESS_POLICIES),
  /** The mailbox `postmaster@` and `abuse@` go to (the RFCs require them), or none yet. */
  postmasterMailboxId: z.string().nullable(),
  dkimSelector: z.string(),
  records: z.array(MailDnsRecordSchema),
  /** How many mailboxes it has. */
  mailboxes: z.number().int(),
  checkedAt: z.iso.datetime({ offset: true }).nullable(),
  verifiedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Since when a check fails: sending stops `MAIL_DOMAIN_GRACE_HOURS` later. */
  failingSince: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});

export type MailDomain = z.infer<typeof MailDomainSchema>;

/** Hours a verified domain keeps sending while a record fails (DNS hiccups). */
export const MAIL_DOMAIN_GRACE_HOURS = 72;

export const MailDomainListSchema = z.object({ domains: z.array(MailDomainSchema) });

export type MailDomainList = z.infer<typeof MailDomainListSchema>;

export const MailDomainCreationSchema = z.object({
  name: HostnameSchema,
  /** The platform's domain rather than the account's own: administrators only. */
  platform: z.boolean().default(false),
  /** Who makes addresses on a platform's domain (an account's own: its owner). */
  addressPolicy: z.enum(MAIL_ADDRESS_POLICIES).default('administrators'),
});

/** Domains an account may have of its own, pending or verified. */
export const MAIL_MAX_ACCOUNT_DOMAINS = 10;

export type MailDomainCreation = z.input<typeof MailDomainCreationSchema>;

export const MailDomainChangeSchema = z.object({
  addressPolicy: z.enum(MAIL_ADDRESS_POLICIES).optional(),
  postmasterMailboxId: z.string().nullable().optional(),
});

export type MailDomainChange = z.input<typeof MailDomainChangeSchema>;

// Hosted mailboxes (administration) ---------------------------------------------------------------

export const MailHostedMailboxSchema = z.object({
  id: z.string(),
  address: z.string(),
  name: z.string().nullable(),
  ownerId: z.string(),
  aliases: z.array(z.string()),
  usedBytes: z.number().int(),
  /** Its own limit; `null`: none. */
  quotaBytes: z.number().int().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});

export type MailHostedMailbox = z.infer<typeof MailHostedMailboxSchema>;

export const MailHostedMailboxListSchema = z.object({
  mailboxes: z.array(MailHostedMailboxSchema),
});

export type MailHostedMailboxList = z.infer<typeof MailHostedMailboxListSchema>;

export const MailHostedMailboxCreationSchema = z.object({
  /** The account it belongs to (from the directory). */
  ownerId: z.string().min(1),
  address: z.email().max(320),
  name: z.string().trim().max(200).nullable().default(null),
  quotaBytes: z.number().int().positive().nullable().default(null),
});

export type MailHostedMailboxCreation = z.input<typeof MailHostedMailboxCreationSchema>;

export const MailHostedMailboxChangeSchema = z.object({
  /** Other addresses delivered to it, which it may send from (on verified domains). */
  aliases: z.array(z.email().max(320)).max(50).optional(),
  quotaBytes: z.number().int().positive().nullable().optional(),
});

export type MailHostedMailboxChange = z.input<typeof MailHostedMailboxChangeSchema>;

// Delivery queue ----------------------------------------------------------------------------------

export const MAIL_RECIPIENT_STATES = ['pending', 'deferred', 'delivered', 'failed'] as const;

export const MailQueueItemSchema = z.object({
  id: z.string(),
  mailboxId: z.string(),
  from: z.string(),
  subject: z.string(),
  recipients: z.array(
    z.object({
      address: z.string(),
      state: z.enum(MAIL_RECIPIENT_STATES),
      /** The recipient's server's last answer, when it refused or failed. */
      lastError: z.string().nullable(),
    }),
  ),
  attempts: z.number().int(),
  nextAttemptAt: z.iso.datetime({ offset: true }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});

export type MailQueueItem = z.infer<typeof MailQueueItemSchema>;

export const MailQueueSchema = z.object({ items: z.array(MailQueueItemSchema) });

export type MailQueue = z.infer<typeof MailQueueSchema>;

// Links to outside mailboxes (IMAP and SMTP) ------------------------------------------------------

export const MailServerEndpointSchema = z.object({
  host: HostnameSchema,
  port: z.number().int().min(1).max(65_535),
  security: z.enum(MAIL_TLS_MODES),
});

export type MailServerEndpoint = z.infer<typeof MailServerEndpointSchema>;

export const MailLinkInputSchema = z.object({
  address: z.email().max(320),
  name: z.string().trim().max(200).nullable().default(null),
  imap: MailServerEndpointSchema,
  smtp: MailServerEndpointSchema,
  username: z.string().min(1).max(320),
  /** Required to link; kept when left out of a change. */
  password: z.string().min(1).max(1000).optional(),
});

export type MailLinkInput = z.input<typeof MailLinkInputSchema>;

export const MailLinkSchema = z.object({
  /** The linked mailbox's id (a `mail.mailbox` of this app). */
  id: z.string(),
  address: z.string(),
  name: z.string().nullable(),
  imap: MailServerEndpointSchema,
  smtp: MailServerEndpointSchema,
  username: z.string(),
  /** The last sign-in's failure, or `null`. */
  error: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});

export type MailLink = z.infer<typeof MailLinkSchema>;

export const MailLinkListSchema = z.object({ links: z.array(MailLinkSchema) });

export type MailLinkList = z.infer<typeof MailLinkListSchema>;

export const MailLinkDiscoveryRequestSchema = z.object({ address: z.email().max(320) });

export const MailLinkDiscoverySchema = z.object({
  /** The servers found (Thunderbird's database, the domain's autoconfig, SRV records). */
  imap: MailServerEndpointSchema.nullable(),
  smtp: MailServerEndpointSchema.nullable(),
  /** The sign-in name these servers expect: the whole address or its local part. */
  username: z.string().nullable(),
  /** A provider taking no password over IMAP (Microsoft): it can't be linked here. */
  oauthOnly: z.string().nullable(),
});

export type MailLinkDiscovery = z.infer<typeof MailLinkDiscoverySchema>;

export const MailLinkTestSchema = z.object({
  imap: z.object({ ok: z.boolean(), message: z.string().nullable() }),
  smtp: z.object({ ok: z.boolean(), message: z.string().nullable() }),
});

export type MailLinkTest = z.infer<typeof MailLinkTestSchema>;

// Preferences -------------------------------------------------------------------------------------

/** Seconds a sent message waits, undoable, before it goes. */
export const MAIL_UNDO_SEND_SECONDS = [0, 5, 10, 20, 30] as const;

export const MailPreferencesSchema = z.object({
  undoSendSeconds: z.union(MAIL_UNDO_SEND_SECONDS.map((value) => z.literal(value))),
  /** `ask`: remote pictures show once asked; `always`: at once. */
  remoteImages: z.enum(['ask', 'always']),
  /** Senders whose remote pictures always show (addresses or `@domain`). */
  imageSenders: z.array(z.string().max(320)).max(1000),
  /** Senders whose mail goes to spam (the mailboxes it hosts; addresses or `@domain`). */
  blockedSenders: z.array(z.string().max(320)).max(1000),
});

export type MailPreferences = z.infer<typeof MailPreferencesSchema>;

export const MailPreferencesInputSchema = MailPreferencesSchema.partial();

export type MailPreferencesInput = z.input<typeof MailPreferencesInputSchema>;

export const DEFAULT_MAIL_PREFERENCES: MailPreferences = {
  undoSendSeconds: 10,
  remoteImages: 'ask',
  imageSenders: [],
  blockedSenders: [],
};
