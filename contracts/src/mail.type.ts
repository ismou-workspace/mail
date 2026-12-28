import { defineEntityType } from '@ismou-workspace/contracts';
import { z } from 'zod';
import {
  MAIL_EMAIL_TOOL_MESSAGES,
  MAIL_EMAIL_TOOLS,
  MAIL_MAILBOX_TOOL_MESSAGES,
  MAIL_MAILBOX_TOOLS,
} from './mail.tools.ts';
import {
  MAIL_BULK_MAX,
  MAIL_LIST_DEFAULT,
  MAIL_LIST_MAX,
  MAIL_LIST_WITH_MAX,
  MAIL_MAX_EMAIL_BYTES,
  MAIL_RECIPIENTS_MAX,
} from './mail-limits.ts';

export * from './mail-limits.ts';

/*
 * `mail.mailbox` and `mail.email`: a mailbox (an address and its folders) and the emails in
 * it, whoever provides them: the mail app (mailboxes on a domain of the platform, and those
 * linked over IMAP and SMTP) or another app. Every provider serves these fields; what a provider
 * can't do, its mailbox says (`capabilities`).
 *
 * Both types share their permissions' names, so a share of a mailbox reaches its emails: `read`
 * (see), `write` (organize: flags, folders, drafts, deletion), `send` (send as the mailbox), and
 * `share`, which builds on `send`: only those who may send as a mailbox share it.
 */

export const MAILBOX_TYPE_ID = 'mail.mailbox';
export const EMAIL_TYPE_ID = 'mail.email';

/** The mailbox's own operations. */
export const MAILBOX_OPERATIONS = {
  /** GET → `MailFolderList`: its folders (or labels), with their counts. */
  folders: 'folders',
  /** POST `MailFolderCreation` → `MailFolder`. */
  createFolder: 'create-folder',
  /** POST `MailFolderChange` → `MailFolder`. */
  updateFolder: 'update-folder',
  /** POST `{ id }` → `MailFolderDeletion`: the folder goes, its emails to the trash. */
  deleteFolder: 'delete-folder',
  /** POST `{ folder }` (its trash or its spam) → 204: deletes what it holds for good. */
  emptyFolder: 'empty-folder',
  /** POST `MailBulkChange` → `MailBulkResult`: one change to many of its emails. */
  bulk: 'bulk',
  /** POST `MailMarkRead` → `MailBulkResult`: everything unread in a folder, marked read. */
  markRead: 'mark-read',
  /**
   * POST multipart (`MAIL_DRAFT_PART`: a `MailDraftInput` as JSON; `MAIL_FILE_PART`: files) →
   * `MailSendResult`: writes and sends an email.
   */
  send: 'send',
  /** PUT `MailboxVisibility` → 204: whether "All inboxes" lists it, for the acting account. */
  visibility: 'visibility',
  /** POST → `MailboxCheckResult`: asks a linked server for new mail now. */
  check: 'check',
} as const;

/** The email's own operations. */
export const EMAIL_OPERATIONS = {
  /** GET → `MailBody`: its HTML (never sanitized: the reader does) and text. */
  body: 'body',
  /** GET `?id=<attachment id>` → the attachment's bytes (`inline` for an inline picture). */
  attachment: 'attachment',
  /** GET → the email as received or sent (`message/rfc822`, an `.eml` download). */
  raw: 'raw',
  /**
   * POST multipart, as an update of a draft → `Email`. An update takes files too; this one can be
   * followed while they upload.
   */
  save: 'save',
  /** POST `MailSendRequest` → `MailSendResult`: sends a draft, after the undo time or at `at`. */
  send: 'send',
  /** POST → 204: a held or scheduled email is a draft again. 409 once it left. */
  cancelSend: 'cancel-send',
  /** POST → `MailDelivery` or `null`: tries delivering again now. */
  retryDelivery: 'retry-delivery',
  /** POST → `MailUnsubscribeResult`. 409 when only the person can, on the list's site. */
  unsubscribe: 'unsubscribe',
} as const;

/** The parts of a multipart creation, update or sending of a draft. */
export const MAIL_DRAFT_PART = 'draft';
export const MAIL_FILE_PART = 'files';

// Shared pieces ----------------------------------------------------------------------------------

/** Someone an email comes from or goes to: their address, and the name shown with it. */
export const MailAddressSchema = z.object({
  address: z.string(),
  name: z.string().nullable(),
});

export type MailAddress = z.infer<typeof MailAddressSchema>;

/** What a sender writes: a valid address, and maybe a name. */
export const MailAddressInputSchema = z.object({
  address: z.email().max(320),
  name: z.string().trim().max(200).nullable().default(null),
});

/** The role a folder plays; custom folders (and Gmail's own labels) have none. */
export const MAIL_FOLDER_ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive'] as const;

export type MailFolderRole = (typeof MAIL_FOLDER_ROLES)[number];

export const MailFolderRoleSchema = z.enum(MAIL_FOLDER_ROLES);

// mail.mailbox -----------------------------------------------------------------------------------

/** Where a mailbox lives: on a domain of the platform, or linked over IMAP and SMTP. */
export const MAILBOX_SOURCES = ['hosted', 'imap'] as const;

export type MailboxSource = (typeof MAILBOX_SOURCES)[number];

/** What the mailbox's provider can do: the web client offers only that. */
export const MailboxCapabilitiesSchema = z.object({
  /** Folders may be created, renamed and deleted. */
  manageFolders: z.boolean(),
  /** Emails in the trash may be deleted for good (and the trash emptied). */
  deleteForever: z.boolean(),
  /** Emails may be sent from it (a mailbox whose domain stopped being verified may not). */
  send: z.boolean(),
  /** A draft may be sent later (`MailSendRequest.at`). */
  scheduledSend: z.boolean(),
  /** Lists understand `thread` (a conversation's emails). */
  threads: z.boolean(),
});

export type MailboxCapabilities = z.infer<typeof MailboxCapabilitiesSchema>;

/** The state of a mailbox's link to where it lives: `error` says why nothing comes through. */
export const MailboxStatusSchema = z.object({
  state: z.enum(['ok', 'error']),
  /** What went wrong, in words to show (a server refusing the password, unreachable...). */
  message: z.string().nullable(),
});

export const MailboxSchema = z.object({
  /** Its address: what it receives at, and sends from by default. */
  address: z.string(),
  /** The name its emails go out with ("Ada Lovelace", "Support"). */
  name: z.string().nullable(),
  source: z.enum(MAILBOX_SOURCES),
  /** Other addresses it may send from. */
  aliases: z.array(MailAddressSchema).default([]),
  /** Added to the emails it sends (HTML), or `null`. */
  signature: z.string().nullable().default(null),
  capabilities: MailboxCapabilitiesSchema,
  status: MailboxStatusSchema,
  /** Emails unread in its inbox, when the provider knows cheaply; otherwise `null`. */
  unread: z.number().int().nonnegative().nullable().default(null),
  /** What it stores and may store, in bytes, when it has a limit it knows. */
  quota: z
    .object({ used: z.number().nonnegative(), limit: z.number().positive().nullable() })
    .nullable()
    .default(null),
  /** For whoever reads it: listed in "All inboxes". */
  visible: z.boolean().default(true),
  /** Linked: when its server last answered, and was last tried. Hosted: `null`. */
  checkedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  triedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  /** Days its trash is kept; `null`: for ever, or its provider decides. */
  trashDays: z.number().int().positive().nullable().default(null),
});

export type Mailbox = z.infer<typeof MailboxSchema>;

export const MailboxVisibilitySchema = z.object({ visible: z.boolean() });

export type MailboxVisibility = z.infer<typeof MailboxVisibilitySchema>;

export const MailboxCheckResultSchema = z.object({
  state: z.enum(['ok', 'error']),
  newEmails: z.number().int().nonnegative(),
  message: z.string().nullable(),
  checkedAt: z.iso.datetime({ offset: true }).nullable(),
  triedAt: z.iso.datetime({ offset: true }),
});

export type MailboxCheckResult = z.infer<typeof MailboxCheckResultSchema>;

/** A new mailbox on a verified domain of the platform (the mail app; others link theirs). */
export const MailboxInputSchema = z.object({
  address: z.email().max(320),
  name: z.string().trim().max(200).nullable().default(null),
});

export type MailboxInput = z.input<typeof MailboxInputSchema>;

/** A change to a mailbox: what it sends as. */
export const MailboxUpdateSchema = z.object({
  name: z.string().trim().max(200).nullable().optional(),
  signature: z.string().max(20_000).nullable().optional(),
});

export type MailboxUpdate = z.input<typeof MailboxUpdateSchema>;

/** A folder of a mailbox, with its counts when the provider knows them. */
export const MailFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: MailFolderRoleSchema.nullable(),
  parentId: z.string().nullable(),
  unread: z.number().int().nonnegative().nullable(),
  total: z.number().int().nonnegative().nullable(),
});

export type MailFolder = z.infer<typeof MailFolderSchema>;

export const MailFolderListSchema = z.object({ folders: z.array(MailFolderSchema) });

export type MailFolderList = z.infer<typeof MailFolderListSchema>;

const FolderNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((name) => !/[/\\]/.test(name), { message: 'A folder name holds no slash.' });

export const MailFolderCreationSchema = z.object({
  name: FolderNameSchema,
  parentId: z.string().nullable().default(null),
});

export type MailFolderCreation = z.input<typeof MailFolderCreationSchema>;

export const MailFolderChangeSchema = z.object({
  id: z.string().min(1),
  name: FolderNameSchema.optional(),
  parentId: z.string().nullable().optional(),
});

export type MailFolderChange = z.input<typeof MailFolderChangeSchema>;

export const MailFolderRefSchema = z.object({ id: z.string().min(1) });

/** The folder to empty: one whose role is `trash` or `spam`. */
export const MailEmptyFolderSchema = z.object({ folder: z.string().min(1) });

/** `mark-read` takes a whole folder, no ids. */
export const MailMarkReadSchema = z.object({ folder: z.string().min(1) });

export type MailMarkRead = z.infer<typeof MailMarkReadSchema>;

/** What undoing a folder's deletion needs. */
export const MailFolderDeletionSchema = z.object({
  folders: z.array(z.object({ path: z.string(), emails: z.array(z.string()) })),
});

export type MailFolderDeletion = z.infer<typeof MailFolderDeletionSchema>;

// mail.email -------------------------------------------------------------------------------------

export const MailAttachmentSchema = z.object({
  /** The provider's own id for it, within the email (`EMAIL_OPERATIONS.attachment`). */
  id: z.string(),
  name: z.string(),
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  /** A picture the HTML shows (`cid:`), rather than a file attached. */
  inline: z.boolean(),
  /** The `Content-ID` the HTML names it by, without its angle brackets. */
  contentId: z.string().nullable(),
});

export type MailAttachment = z.infer<typeof MailAttachmentSchema>;

/** What the receiving server found of the sender's authentication, when it checked. */
export const MAIL_AUTH_RESULTS = [
  'pass',
  'fail',
  'softfail',
  'neutral',
  'none',
  'temperror',
  'permerror',
] as const;

export const MailAuthenticationSchema = z.object({
  spf: z.enum(MAIL_AUTH_RESULTS),
  dkim: z.enum(MAIL_AUTH_RESULTS),
  dmarc: z.enum(MAIL_AUTH_RESULTS),
});

export type MailAuthentication = z.infer<typeof MailAuthenticationSchema>;

/** What is still to deliver, or failed, of an email sent. */
export const MailDeliverySchema = z.object({
  /** `waiting`: under 4 h. `delayed`: later than that. `failed`: given up, or refused. */
  state: z.enum(['waiting', 'delayed', 'failed']),
  recipients: z.array(
    z.object({
      address: z.string(),
      state: z.enum(['waiting', 'failed']),
      error: z.string().nullable(),
    }),
  ),
  since: z.iso.datetime({ offset: true }),
  nextAttemptAt: z.iso.datetime({ offset: true }).nullable(),
  /** When the server stops trying; `null` once it stopped. */
  givesUpAt: z.iso.datetime({ offset: true }).nullable(),
});

export type MailDelivery = z.infer<typeof MailDeliverySchema>;

export const EmailSchema = z.object({
  /** The mailbox it lies in (its parent). */
  mailboxId: z.string(),
  /** The folders it lies in: one, as the list it is. */
  folders: z.array(z.string()),
  /** Its conversation, when the provider groups them. */
  threadId: z.string().nullable(),
  /** Its `Message-ID`, `In-Reply-To` and `References` headers, without angle brackets. */
  messageId: z.string().nullable(),
  inReplyTo: z.string().nullable(),
  references: z.array(z.string()).default([]),
  subject: z.string(),
  from: MailAddressSchema.nullable(),
  /** Who sent it on `from`'s behalf (`Sender`), when it differs. */
  sender: MailAddressSchema.nullable().default(null),
  replyTo: z.array(MailAddressSchema).default([]),
  to: z.array(MailAddressSchema).default([]),
  cc: z.array(MailAddressSchema).default([]),
  /** Known for what the mailbox sent (and its drafts) only. */
  bcc: z.array(MailAddressSchema).default([]),
  /** When it was sent (its `Date`), else received; a draft's last change. */
  date: z.iso.datetime({ offset: true }),
  /** The start of its text, on one line. */
  snippet: z.string(),
  /** Its size as received, in bytes, when known. */
  size: z.number().int().nonnegative().nullable(),
  unread: z.boolean(),
  flagged: z.boolean(),
  answered: z.boolean(),
  draft: z.boolean(),
  attachments: z.array(MailAttachmentSchema).default([]),
  /** The sender's authentication as the receiving server found it, when it says. */
  authentication: MailAuthenticationSchema.nullable().default(null),
  /** The account that sent it from a shared mailbox (the mail app keeps it); `null` otherwise. */
  sentBy: z.string().nullable().default(null),
  /** `held`: sent, waiting for the undo time. `scheduled`: waiting for a date someone chose. */
  sending: z
    .object({ state: z.enum(['held', 'scheduled']), at: z.iso.datetime({ offset: true }) })
    .nullable()
    .default(null),
  delivery: MailDeliverySchema.nullable().default(null),
  /** Someone asks something of the mailbox's owner, and has no answer yet. */
  needsReply: z.boolean().default(false),
  /** It holds a calendar invitation (`mail.invitation`). */
  invitation: z.boolean().default(false),
  /** Why its scheduled sending failed, until it is written or sent again; `null` otherwise. */
  sendError: z.string().nullable().default(null),
  /** How to leave the list it came from; `null`: not a list. */
  unsubscribe: z
    .object({ kind: z.enum(['one-click', 'email', 'web']), url: z.url() })
    .nullable()
    .default(null),
  /** When this mailbox unsubscribed from that sender. */
  unsubscribedAt: z.iso.datetime({ offset: true }).nullable().default(null),
});

export type Email = z.infer<typeof EmailSchema>;

/** An email's content, for the reader to show: its HTML is the sender's, untouched. */
export const MailBodySchema = z.object({
  html: z.string().nullable(),
  text: z.string().nullable(),
});

export type MailBody = z.infer<typeof MailBodySchema>;

/**
 * A draft, as a creation (`create` in a mailbox: multipart, `MAIL_DRAFT_PART` and its new
 * `MAIL_FILE_PART` files) or the mailbox's `send`, and as an update of a draft (the same parts).
 */
export const MailDraftInputSchema = z.object({
  /** The address it goes out from: the mailbox's own or one of its aliases. */
  from: z.email().max(320),
  to: z.array(MailAddressInputSchema).max(MAIL_RECIPIENTS_MAX).default([]),
  cc: z.array(MailAddressInputSchema).max(MAIL_RECIPIENTS_MAX).default([]),
  bcc: z.array(MailAddressInputSchema).max(MAIL_RECIPIENTS_MAX).default([]),
  subject: z.string().max(1000).default(''),
  /** The content as HTML (the composer's); its text part is made from it. */
  html: z.string().max(MAIL_MAX_EMAIL_BYTES).default(''),
  /** The email (an id of the same mailbox) it answers: its headers thread the reply. */
  replyTo: z.string().nullable().default(null),
  /** The email (an id of the same mailbox) it forwards: its attachments may be kept. */
  forwardOf: z.string().nullable().default(null),
  /**
   * Attachments it already holds that it keeps (a draft's own, or the forwarded email's):
   * their ids. The new ones come as `MAIL_FILE_PART` files.
   */
  keepAttachments: z.array(z.string()).max(100).default([]),
});

export type MailDraftInput = z.input<typeof MailDraftInputSchema>;
export type ParsedMailDraft = z.output<typeof MailDraftInputSchema>;

/** A change to an email (`update`): its flags, and the folder it lies in. */
export const EmailUpdateSchema = z.object({
  unread: z.boolean().optional(),
  flagged: z.boolean().optional(),
  folder: z.string().min(1).optional(),
});

export type EmailUpdate = z.input<typeof EmailUpdateSchema>;

/** The changes `bulk` makes to many emails of one mailbox. */
export const MAIL_BULK_ACTIONS = [
  'read',
  'unread',
  'flag',
  'unflag',
  'move',
  'trash',
  'restore',
  'delete',
] as const;

export const MailBulkChangeSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(MAIL_BULK_MAX),
    action: z.enum(MAIL_BULK_ACTIONS),
    /**
     * `move`: an id, a role or `name:<path>`, made when the mailbox has none.
     * `restore`: where to put them back; left out, where they were, else the inbox.
     */
    folder: z.string().min(1).optional(),
  })
  .refine((change) => change.action !== 'move' || change.folder !== undefined, {
    message: 'A move names its folder.',
    path: ['folder'],
  });

export type MailBulkChange = z.input<typeof MailBulkChangeSchema>;

export const MailBulkResultSchema = z.object({
  /** Only what really changed: undoing it touches nothing else. */
  done: z.array(
    z.object({
      previousId: z.string(),
      /** Its id now; `null` when a linked server doesn't say. */
      id: z.string().nullable(),
      /** The folder it was in. */
      previousFolder: z.string(),
    }),
  ),
  failed: z.array(z.string()),
});

export type MailBulkResult = z.infer<typeof MailBulkResultSchema>;

/** Sending a draft: at `at`, or (`null`) now, after the sender's undo time. */
export const MailSendRequestSchema = z.object({
  at: z.iso.datetime({ offset: true }).nullable().default(null),
});

export type MailSendRequest = z.input<typeof MailSendRequestSchema>;

export const MailSendResultSchema = z.object({
  /** The email held, with its draft's id. */
  id: z.string(),
  state: z.enum(['held', 'scheduled']),
  /** When it leaves. */
  at: z.iso.datetime({ offset: true }),
});

export type MailSendResult = z.infer<typeof MailSendResultSchema>;

/** `requested`: the list took it. `sending`: an email asks for it, held like any other. */
export const MailUnsubscribeResultSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('requested') }),
  z.object({
    state: z.literal('sending'),
    id: z.string(),
    at: z.iso.datetime({ offset: true }),
  }),
]);

export type MailUnsubscribeResult = z.infer<typeof MailUnsubscribeResultSchema>;

/** What a list of emails takes (every parameter optional). */
export const EMAIL_LIST_PARAMS = {
  /** A mailbox id: its emails only. */
  mailbox: 'mailbox',
  /** A folder id, or a role (`inbox`): within every mailbox listed, the folder playing it. */
  folder: 'folder',
  /** Words and operators (`mailSearchOf`). */
  search: 'search',
  /** A conversation's emails (`threadId`), in every folder but the trash and the spam. */
  thread: 'thread',
  /** Those dated strictly before (an ISO instant): the next page of a list by date. */
  before: 'before',
  /** At most this many (`MAIL_LIST_DEFAULT`, at most `MAIL_LIST_MAX`). */
  limit: 'limit',
  /** `true`: unread ones only. */
  unread: 'unread',
  /** `true`: flagged ones only; without a folder, in every one but the trash and the spam. */
  flagged: 'flagged',
  /** `true`: those holding a file that isn't inline. */
  attachments: 'attachments',
  /** `true`: those still to answer. */
  needsReply: 'needsReply',
  /**
   * Addresses, comma separated (`MAIL_LIST_WITH_MAX` at most): from, to or cc any of them, in
   * every folder but the trash and the spam unless `folder` says otherwise.
   */
  with: 'with',
  /** `scheduled`: held and scheduled emails, the soonest first; `folder` and `before` ignored. */
  sending: 'sending',
  /** `true`: without the mailboxes the acting account hides from "All inboxes". */
  visible: 'visible',
} as const;

const only = z.literal('true').optional();

const withAddresses = z
  .string()
  .trim()
  .min(3)
  .max(MAIL_LIST_WITH_MAX * 322)
  .transform((value, context) => {
    const addresses = value.split(',').map((address) => address.trim().toLowerCase());
    if (addresses.length > MAIL_LIST_WITH_MAX) {
      context.addIssue({ code: 'custom', message: 'Too many addresses.' });
    }
    return addresses;
  });

export const EmailListParamsSchema = z.object({
  mailbox: z.string().min(1).optional(),
  /** An id, a role, or `name:<path>`: the folder of that path in each mailbox, whatever the case. */
  folder: z.string().min(1).optional(),
  search: z.string().trim().max(500).optional(),
  thread: z.string().min(1).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(MAIL_LIST_MAX).default(MAIL_LIST_DEFAULT),
  unread: only,
  flagged: only,
  attachments: only,
  needsReply: only,
  with: withAddresses.optional(),
  sending: z.literal('scheduled').optional(),
  visible: only,
});

export type EmailListParams = z.output<typeof EmailListParamsSchema>;

/** What Artemis is told the list takes besides words and a limit. */
const AssistantListParamsSchema = z.object({
  mailbox: z.string().optional().describe('The id of a mailbox: its emails only.'),
  folder: z
    .string()
    .optional()
    .describe('A role (inbox, sent, drafts, trash, spam, archive) or name:<folder path>.'),
  thread: z.string().optional().describe('The id of a conversation: its emails.'),
  before: z.string().optional().describe('Only emails dated before this ISO 8601 instant.'),
  unread: z.literal('true').optional().describe('Unread only.'),
  flagged: z.literal('true').optional().describe('Starred only.'),
  attachments: z.literal('true').optional().describe('With attached files only.'),
  needsReply: z.literal('true').optional().describe('Still to answer only.'),
  with: z
    .string()
    .optional()
    .describe('Email addresses, comma separated, 20 at most: from, to or cc any of them.'),
  sending: z.literal('scheduled').optional().describe('Emails waiting to leave.'),
});

/** Whether a folder id names a role (`inbox`) rather than one folder. */
export function isFolderRole(folder: string): folder is MailFolderRole {
  return (MAIL_FOLDER_ROLES as readonly string[]).includes(folder);
}

// Definitions --------------------------------------------------------------------------------------

const PERMISSIONS = { read: null, write: 'read', send: 'write', share: 'send' } as const;

const MAILBOX_LEVELS = [
  { id: 'read', permissions: ['read'] },
  { id: 'organize', permissions: ['read', 'write'] },
  { id: 'send', permissions: ['read', 'write', 'send'] },
  { id: 'manage', permissions: ['read', 'write', 'send', 'share'] },
];

/** One email is never a way to send as its mailbox. */
const EMAIL_LEVELS = MAILBOX_LEVELS.slice(0, 2);

export const mailboxType = defineEntityType({
  id: MAILBOX_TYPE_ID,
  version: 1,
  parent: null,
  titleFields: ['address'],
  data: MailboxSchema,
  permissions: PERMISSIONS,
  operations: {
    list: 'read',
    read: 'read',
    create: 'write',
    update: 'write',
    delete: 'write',
    [MAILBOX_OPERATIONS.folders]: 'read',
    [MAILBOX_OPERATIONS.createFolder]: 'write',
    [MAILBOX_OPERATIONS.updateFolder]: 'write',
    [MAILBOX_OPERATIONS.deleteFolder]: 'write',
    [MAILBOX_OPERATIONS.emptyFolder]: 'write',
    [MAILBOX_OPERATIONS.bulk]: 'write',
    [MAILBOX_OPERATIONS.markRead]: 'write',
    [MAILBOX_OPERATIONS.send]: 'send',
    [MAILBOX_OPERATIONS.visibility]: 'read',
    [MAILBOX_OPERATIONS.check]: 'read',
  },
  view: {
    shape: 'record',
    title: { field: 'address' },
    subtitle: { field: 'name' },
    status: { field: 'status.message' },
  },
  tools: MAIL_MAILBOX_TOOLS,
  levels: MAILBOX_LEVELS,
  messages: {
    en: {
      name: 'Mailbox',
      plural: 'Mailboxes',
      permissions: {
        read: {
          label: 'Read mail',
          description: 'See mailboxes, their folders and their emails.',
        },
        write: {
          label: 'Organize mail',
          description: 'Mark, move, file and delete emails, write drafts, manage folders.',
        },
        send: { label: 'Send mail', description: 'Send emails from these mailboxes.' },
        share: { label: 'Share mailboxes', description: 'Share mailboxes with other people.' },
      },
      operations: {
        list: 'List mailboxes',
        read: 'View a mailbox',
        create: 'Create mailboxes',
        update: 'Change a mailbox',
        delete: 'Delete mailboxes',
        folders: 'List folders',
        'create-folder': 'Create folders',
        'update-folder': 'Rename and move folders',
        'delete-folder': 'Delete folders',
        'empty-folder': 'Empty the trash or the spam',
        bulk: 'Change many emails',
        send: 'Send emails',
        'mark-read': 'Mark a folder as read',
        visibility: 'Show or hide in All inboxes',
        check: 'Check for new mail',
      },
      tools: MAIL_MAILBOX_TOOL_MESSAGES.en.tools,
      fields: MAIL_MAILBOX_TOOL_MESSAGES.en.fields,
      levels: {
        read: { name: 'Can read' },
        organize: { name: 'Can organize' },
        send: { name: 'Can send' },
        manage: { name: 'Can manage' },
      },
    },
    fr: {
      name: 'Boîte mail',
      plural: 'Boîtes mail',
      permissions: {
        read: {
          label: 'Lire les mails',
          description: 'Voir les boîtes mail, leurs dossiers et leurs e-mails.',
        },
        write: {
          label: 'Organiser les mails',
          description:
            'Marquer, déplacer, classer et supprimer des e-mails, écrire des brouillons, gérer les dossiers.',
        },
        send: {
          label: 'Envoyer des mails',
          description: 'Envoyer des e-mails depuis ces boîtes.',
        },
        share: {
          label: 'Partager les boîtes mail',
          description: "Partager des boîtes mail avec d'autres personnes.",
        },
      },
      operations: {
        list: 'Lister les boîtes mail',
        read: 'Voir une boîte mail',
        create: 'Créer des boîtes mail',
        update: 'Modifier une boîte mail',
        delete: 'Supprimer des boîtes mail',
        folders: 'Lister les dossiers',
        'create-folder': 'Créer des dossiers',
        'update-folder': 'Renommer et déplacer des dossiers',
        'delete-folder': 'Supprimer des dossiers',
        'empty-folder': 'Vider la corbeille ou les spams',
        bulk: 'Modifier plusieurs e-mails',
        send: 'Envoyer des e-mails',
        'mark-read': 'Marquer un dossier comme lu',
        visibility: 'Afficher ou masquer dans toutes les boîtes',
        check: 'Relever le courrier',
      },
      tools: MAIL_MAILBOX_TOOL_MESSAGES.fr.tools,
      fields: MAIL_MAILBOX_TOOL_MESSAGES.fr.fields,
      levels: {
        read: { name: 'Peut lire' },
        organize: { name: 'Peut ranger' },
        send: { name: 'Peut envoyer' },
        manage: { name: 'Peut gérer' },
      },
    },
  },
});

export const emailType = defineEntityType({
  id: EMAIL_TYPE_ID,
  version: 1,
  parent: MAILBOX_TYPE_ID,
  titleFields: ['subject'],
  data: EmailSchema,
  permissions: PERMISSIONS,
  operations: {
    list: 'read',
    read: 'read',
    create: 'write',
    update: 'write',
    delete: 'write',
    [EMAIL_OPERATIONS.body]: 'read',
    [EMAIL_OPERATIONS.attachment]: 'read',
    [EMAIL_OPERATIONS.raw]: 'read',
    [EMAIL_OPERATIONS.save]: 'write',
    [EMAIL_OPERATIONS.send]: 'send',
    [EMAIL_OPERATIONS.cancelSend]: 'send',
    [EMAIL_OPERATIONS.retryDelivery]: 'send',
    [EMAIL_OPERATIONS.unsubscribe]: 'send',
  },
  searchable: true,
  listParams: AssistantListParamsSchema,
  view: {
    shape: 'message',
    from: [{ field: 'from.name' }, { field: 'from.address' }, { message: 'unknownSender' }],
    subject: [{ field: 'subject' }, { message: 'noSubject' }],
    excerpt: { field: 'snippet' },
    date: { field: 'date' },
    unread: { field: 'unread' },
    attachments: { field: 'attachments' },
  },
  tools: MAIL_EMAIL_TOOLS,
  levels: EMAIL_LEVELS,
  messages: {
    en: {
      name: 'Email',
      plural: 'Emails',
      permissions: {
        read: { label: 'Read emails', description: 'See emails and their attachments.' },
        write: {
          label: 'Organize emails',
          description: 'Mark, move and delete emails, and write drafts.',
        },
        send: { label: 'Send emails', description: 'Send drafts.' },
        share: { label: 'Share emails', description: 'Share emails with other people.' },
      },
      operations: {
        list: 'List emails',
        read: 'View an email',
        create: 'Write drafts',
        update: 'Mark, move and edit emails',
        delete: 'Delete emails for good',
        body: 'Read an email',
        attachment: 'Open attachments',
        raw: 'Download emails',
        save: 'Save drafts and their files',
        send: 'Send drafts',
        'cancel-send': 'Cancel a sending',
        'retry-delivery': 'Try delivering again',
        unsubscribe: 'Unsubscribe from lists',
      },
      texts: { unknownSender: 'Unknown sender', noSubject: '(no subject)' },
      tools: MAIL_EMAIL_TOOL_MESSAGES.en.tools,
      fields: MAIL_EMAIL_TOOL_MESSAGES.en.fields,
      levels: { read: { name: 'Can read' }, organize: { name: 'Can organize' } },
    },
    fr: {
      name: 'E-mail',
      plural: 'E-mails',
      permissions: {
        read: {
          label: 'Lire les e-mails',
          description: 'Voir les e-mails et leurs pièces jointes.',
        },
        write: {
          label: 'Organiser les e-mails',
          description: 'Marquer, déplacer et supprimer des e-mails, et écrire des brouillons.',
        },
        send: { label: 'Envoyer des e-mails', description: 'Envoyer des brouillons.' },
        share: {
          label: 'Partager les e-mails',
          description: "Partager des e-mails avec d'autres personnes.",
        },
      },
      operations: {
        list: 'Lister les e-mails',
        read: 'Voir un e-mail',
        create: 'Écrire des brouillons',
        update: 'Marquer, déplacer et modifier des e-mails',
        delete: 'Supprimer des e-mails définitivement',
        body: 'Lire un e-mail',
        attachment: 'Ouvrir les pièces jointes',
        raw: 'Télécharger des e-mails',
        save: 'Enregistrer des brouillons et leurs fichiers',
        send: 'Envoyer des brouillons',
        'cancel-send': 'Annuler un envoi',
        'retry-delivery': 'Réessayer la remise',
        unsubscribe: 'Se désinscrire de listes',
      },
      texts: { unknownSender: 'Expéditeur inconnu', noSubject: '(sans objet)' },
      tools: MAIL_EMAIL_TOOL_MESSAGES.fr.tools,
      fields: MAIL_EMAIL_TOOL_MESSAGES.fr.fields,
      levels: { read: { name: 'Peut lire' }, organize: { name: 'Peut ranger' } },
    },
  },
});
