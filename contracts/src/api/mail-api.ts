import type { LiveTopic } from '@ismou-workspace/contracts';
import { z } from 'zod';
import { MAIL_TRASH_DAYS, MAIL_UNDO_SECONDS } from '../mail-limits.ts';

/*
 * What Mail's API has that isn't an entity: the reader's preferences, the pictures of emails it
 * fetches, its pages, and the words its domains and servers are stored in. Settings are drawn by
 * the core from what the server describes: their shapes are the server's own.
 */

export const MAIL_API_PATHS = {
  /** GET → `MailPreferences`; PATCH (`MailPreferencesChange`): the signed-in account's. */
  preferences: '/api/mail/preferences',
  /** GET `?url=` → a remote picture of an email, fetched by the server (the reader's IP hidden). */
  image: '/api/mail/image',
  /** GET → `MailLimits`: what the server takes. */
  limits: '/api/mail/limits',
} as const;

/** The web client's pages of a mailbox and of an email (each entity's `url`), any provider's. */
export const MAIL_PAGE_PATHS = {
  mailbox: '/mailboxes/:providerId/:ownerId/:mailboxId',
  email: '/emails/:providerId/:ownerId/:emailId',
} as const;

/** The topic of the app's own data (live updates): the account's preferences, to that account. */
export const MAIL_LIVE_TOPICS = {
  preferences: 'preferences',
} as const satisfies Record<string, LiveTopic>;

export type MailLiveTopic = (typeof MAIL_LIVE_TOPICS)[keyof typeof MAIL_LIVE_TOPICS];

// Domains and servers -----------------------------------------------------------------------------

export const HostnameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(253)
  .regex(/^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/, {
    message: 'A host name, such as mail.example.com.',
  });

export const MAIL_TLS_MODES = ['tls', 'starttls', 'none'] as const;

export type MailTlsMode = (typeof MAIL_TLS_MODES)[number];

export const MailServerEndpointSchema = z.object({
  host: HostnameSchema,
  port: z.number().int().min(1).max(65_535),
  security: z.enum(MAIL_TLS_MODES),
});

export type MailServerEndpoint = z.infer<typeof MailServerEndpointSchema>;

export const MAIL_CHECK_STATUSES = ['ok', 'warning', 'error', 'skipped'] as const;

export type MailCheckStatus = (typeof MAIL_CHECK_STATUSES)[number];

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

/**
 * Why a check fails, or what to know: kept as a key and what it names, worded in the reader's
 * language when shown. `text` holds what a mail server said, shown as received.
 */
export const MailCheckMessageSchema = z.object({
  key: z.string(),
  params: z.record(z.string(), z.string()).default({}),
});

export type MailCheckMessage = z.input<typeof MailCheckMessageSchema>;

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
  message: MailCheckMessageSchema.nullable(),
});

export type MailDnsRecord = z.infer<typeof MailDnsRecordSchema>;

/** Where a domain's DNS is managed, as its name servers tell: to set its records there. */
export const MailDnsHostSchema = z.object({
  name: z.string(),
  /** Its page managing DNS records, when it has one page for every domain. */
  url: z.url().nullable(),
});

export type MailDnsHost = z.infer<typeof MailDnsHostSchema>;

/** Hours a verified domain keeps sending while a record fails (DNS hiccups). */
export const MAIL_DOMAIN_GRACE_HOURS = 72;

/** Domains an account may have of its own, pending or verified. */
export const MAIL_MAX_ACCOUNT_DOMAINS = 10;

// Preferences -------------------------------------------------------------------------------------

/** `ada@example.org`, or `@example.org` for the whole domain. Lower case. */
export const MailSenderRuleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .regex(/^[^\s@]*@[^\s@]+\.[^\s@]+$/);

const senderRules = z.array(MailSenderRuleSchema).max(1000);

export const MailPreferencesSchema = z.object({
  /** `ask`: remote pictures show once asked; `always`: at once. */
  remoteImages: z.enum(['ask', 'always']),
  /** Senders whose remote pictures always show. */
  imageSenders: senderRules,
  /** Senders whose mail goes to spam. */
  blockedSenders: senderRules,
  /** The seconds a sending can be undone. */
  undoSeconds: z.union(MAIL_UNDO_SECONDS.map((seconds) => z.literal(seconds))),
  signReplies: z.boolean(),
  /** The days the trash is kept; `null`: never emptied. */
  trashDays: z.union(MAIL_TRASH_DAYS.map((days) => z.literal(days))).nullable(),
});

export type MailPreferences = z.infer<typeof MailPreferencesSchema>;

const ruleChange = z
  .object({ add: MailSenderRuleSchema })
  .or(z.object({ remove: MailSenderRuleSchema }))
  .optional();

/** What the reader changes itself; everything else changes in Settings. */
export const MailPreferencesChangeSchema = z.object({
  imageSenders: ruleChange,
  blockedSenders: ruleChange,
});

export type MailPreferencesChange = z.input<typeof MailPreferencesChangeSchema>;

export const DEFAULT_MAIL_PREFERENCES: MailPreferences = {
  remoteImages: 'ask',
  imageSenders: [],
  blockedSenders: [],
  undoSeconds: 8,
  signReplies: true,
  trashDays: 30,
};

export const MailLimitsSchema = z.object({
  /** The largest email it takes, as sent (its files encoded). */
  maxEmailBytes: z.number().int().positive(),
});

export type MailLimits = z.infer<typeof MailLimitsSchema>;
