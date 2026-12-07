import { defineEntityType } from '@ismou-workspace/contracts';
import { z } from 'zod';

/*
 * `mail.mailbox` and `mail.message`: a mailbox (an address and its folders) and the messages in
 * it, whoever provides them: the mail app (mailboxes on a domain of the platform, and those
 * linked over IMAP and SMTP) or a bridge (Gmail). Every provider serves these fields; what a
 * provider can't do, its mailbox says (`capabilities`).
 *
 * Both types share their permissions' names, so a share of a mailbox reaches its messages: `read`
 * (see), `write` (organize: flags, folders, drafts, deletion), `send` (send as the mailbox), and
 * `share`, which builds on `send`: only those who may send as a mailbox share it.
 */

export const MAILBOX_TYPE_ID = 'mail.mailbox';
export const MESSAGE_TYPE_ID = 'mail.message';

/** The mailbox's own operations. */
export const MAILBOX_OPERATIONS = {
  /** GET → `MailFolderList`: its folders (or labels), with their counts. */
  folders: 'folders',
  /** POST `MailFolderCreation` → `MailFolder`. */
  createFolder: 'create-folder',
  /** POST `MailFolderChange` → `MailFolder`. */
  updateFolder: 'update-folder',
  /** POST `{ id }` → 204: the folder and what it holds (its messages go to the trash). */
  deleteFolder: 'delete-folder',
  /** POST `{ folder }` (its trash or its spam) → 204: deletes what it holds for good. */
  emptyFolder: 'empty-folder',
  /** POST `MailBulkChange` → `MailBulkResult`: one change to many of its messages. */
  bulk: 'bulk',
  /**
   * POST multipart (`MAIL_DRAFT_PART`: a `MailDraftInput` as JSON; `MAIL_FILE_PART`: files) →
   * `MailSendResult`: writes and sends a message at once.
   */
  send: 'send',
} as const;

/** The message's own operations. */
export const MESSAGE_OPERATIONS = {
  /** GET → `MailBody`: its HTML (never sanitized: the reader does) and text. */
  body: 'body',
  /** GET `?id=<attachment id>` → the attachment's bytes (`inline` for an inline picture). */
  attachment: 'attachment',
  /** GET → the message as received or sent (`message/rfc822`, an `.eml` download). */
  raw: 'raw',
  /** POST `MailSendRequest` → `MailSendResult`: sends a draft (now, or at `at`). */
  send: 'send',
} as const;

/** The parts of a multipart creation, update or sending of a draft. */
export const MAIL_DRAFT_PART = 'draft';
export const MAIL_FILE_PART = 'files';

/** The largest message a provider takes or sends, attachments included (encoded). */
export const MAIL_MAX_MESSAGE_BYTES = 35 * 1024 * 1024;
/** A list answers at most this many messages; `MAIL_LIST_DEFAULT` when `limit` says nothing. */
export const MAIL_LIST_MAX = 100;
export const MAIL_LIST_DEFAULT = 50;
/** At most this many messages in one `bulk` change. */
export const MAIL_BULK_MAX = 500;
/** At most this many recipients (to, cc and bcc together) in one message. */
export const MAIL_RECIPIENTS_MAX = 100;

// Shared pieces ----------------------------------------------------------------------------------

/** Someone a message comes from or goes to: their address, and the name shown with it. */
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

/** Where a mailbox lives: on a domain of the platform, linked over IMAP/SMTP, or at Gmail. */
export const MAILBOX_SOURCES = ['hosted', 'imap', 'gmail'] as const;

export type MailboxSource = (typeof MAILBOX_SOURCES)[number];

/** What the mailbox's provider can do: the web client offers only that. */
export const MailboxCapabilitiesSchema = z.object({
  /** A message may lie in several folders at once (Gmail's labels); otherwise in one. */
  labels: z.boolean(),
  /** Folders may be created, renamed and deleted. */
  manageFolders: z.boolean(),
  /** Messages in the trash may be deleted for good (and the trash emptied). */
  deleteForever: z.boolean(),
  /** Messages may be sent from it (a mailbox whose domain stopped being verified may not). */
  send: z.boolean(),
  /** A draft may be sent later (`MailSendRequest.at`). */
  scheduledSend: z.boolean(),
  /** Lists understand `thread` (a conversation's messages). */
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
  /** The name its messages go out with ("Ada Lovelace", "Support"). */
  name: z.string().nullable(),
  source: z.enum(MAILBOX_SOURCES),
  /** Other addresses it may send from (aliases, Gmail's "send as"). */
  aliases: z.array(MailAddressSchema).default([]),
  /** Added to the messages it sends (HTML), or `null`. */
  signature: z.string().nullable().default(null),
  capabilities: MailboxCapabilitiesSchema,
  status: MailboxStatusSchema,
  /** Messages unread in its inbox, when the provider knows cheaply; otherwise `null`. */
  unread: z.number().int().nonnegative().nullable().default(null),
  /** What it stores and may store, in bytes, when it has a limit it knows. */
  quota: z
    .object({ used: z.number().nonnegative(), limit: z.number().positive().nullable() })
    .nullable()
    .default(null),
});

export type Mailbox = z.infer<typeof MailboxSchema>;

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

/** A folder of a mailbox (or a Gmail label), with its counts when the provider knows them. */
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

// mail.message -----------------------------------------------------------------------------------

export const MailAttachmentSchema = z.object({
  /** The provider's own id for it, within the message (`MESSAGE_OPERATIONS.attachment`). */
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

export const MessageSchema = z.object({
  /** The mailbox it lies in (its parent). */
  mailboxId: z.string(),
  /** The folders it lies in: one, or several where the mailbox has labels. */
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
  seen: z.boolean(),
  flagged: z.boolean(),
  answered: z.boolean(),
  draft: z.boolean(),
  attachments: z.array(MailAttachmentSchema).default([]),
  /** The sender's authentication as the receiving server found it, when it says. */
  authentication: MailAuthenticationSchema.nullable().default(null),
  /** The account that sent it from a shared mailbox (the mail app keeps it); `null` otherwise. */
  sentBy: z.string().nullable().default(null),
  /** When a draft is to be sent (`MailSendRequest.at`); `null` when it isn't scheduled. */
  scheduledAt: z.iso.datetime({ offset: true }).nullable().default(null),
  /** The `List-Unsubscribe` address (an `https:` or `mailto:` URL) a list gives, if any. */
  unsubscribe: z.string().nullable().default(null),
});

export type Message = z.infer<typeof MessageSchema>;

/** A message's content, for the reader to show: its HTML is the sender's, untouched. */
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
  html: z.string().max(MAIL_MAX_MESSAGE_BYTES).default(''),
  /** The message (an id of the same mailbox) it answers: its headers thread the reply. */
  replyTo: z.string().nullable().default(null),
  /** The message (an id of the same mailbox) it forwards: its attachments may be kept. */
  forwardOf: z.string().nullable().default(null),
  /**
   * Attachments it already holds that it keeps (a draft's own, or the forwarded message's):
   * their ids. The new ones come as `MAIL_FILE_PART` files.
   */
  keepAttachments: z.array(z.string()).max(100).default([]),
});

export type MailDraftInput = z.input<typeof MailDraftInputSchema>;
export type ParsedMailDraft = z.output<typeof MailDraftInputSchema>;

/**
 * A change to a message (`update`): its flags, and the folders it lies in. `folder` moves it
 * (out of every other); `addFolders` and `removeFolders` label it (mailboxes with `labels`).
 */
export const MessageUpdateSchema = z.object({
  seen: z.boolean().optional(),
  flagged: z.boolean().optional(),
  folder: z.string().min(1).optional(),
  addFolders: z.array(z.string().min(1)).optional(),
  removeFolders: z.array(z.string().min(1)).optional(),
});

export type MessageUpdate = z.input<typeof MessageUpdateSchema>;

/** The changes `bulk` makes to many messages of one mailbox. */
export const MAIL_BULK_ACTIONS = [
  'read',
  'unread',
  'flag',
  'unflag',
  'move',
  'trash',
  'delete',
] as const;

export const MailBulkChangeSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(MAIL_BULK_MAX),
    action: z.enum(MAIL_BULK_ACTIONS),
    /** Where `move` puts them. */
    folder: z.string().min(1).optional(),
  })
  .refine((change) => change.action !== 'move' || change.folder !== undefined, {
    message: 'A move names its folder.',
    path: ['folder'],
  });

export type MailBulkChange = z.input<typeof MailBulkChangeSchema>;

export const MailBulkResultSchema = z.object({
  /** The ids changed (`trash` may give them new ones: the old ones aren't listed again). */
  done: z.array(z.string()),
  /** The ids it couldn't change (gone, or out of reach). */
  failed: z.array(z.string()),
});

export type MailBulkResult = z.infer<typeof MailBulkResultSchema>;

/** Sending a draft: now, or later (`at`, where the mailbox can `scheduledSend`). */
export const MailSendRequestSchema = z.object({
  at: z.iso.datetime({ offset: true }).nullable().default(null),
});

export type MailSendRequest = z.input<typeof MailSendRequestSchema>;

export const MailSendResultSchema = z.object({
  /** The message sent (in the mailbox's sent folder), or the draft scheduled. */
  id: z.string(),
  /** `sent`: on its way (accepted, or queued for delivery); `scheduled`: waits for `at`. */
  state: z.enum(['sent', 'scheduled']),
});

export type MailSendResult = z.infer<typeof MailSendResultSchema>;

/** What a list of messages takes (every parameter optional). */
export const MESSAGE_LIST_PARAMS = {
  /** A mailbox id: its messages only. */
  mailbox: 'mailbox',
  /** A folder id, or a role (`inbox`): within every mailbox listed, the folder playing it. */
  folder: 'folder',
  /** Words and operators (`mailSearchOf`). */
  search: 'search',
  /** A conversation's messages (`threadId`), in every folder but the trash and the spam. */
  thread: 'thread',
  /** Those dated strictly before (an ISO instant): the next page of a list by date. */
  before: 'before',
  /** At most this many (`MAIL_LIST_DEFAULT`, at most `MAIL_LIST_MAX`). */
  limit: 'limit',
  /** `true`: unread ones only. */
  unread: 'unread',
  /** `true`: flagged ones only. */
  flagged: 'flagged',
} as const;

export const MessageListParamsSchema = z.object({
  mailbox: z.string().min(1).optional(),
  folder: z.string().min(1).optional(),
  search: z.string().trim().max(500).optional(),
  thread: z.string().min(1).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(MAIL_LIST_MAX).default(MAIL_LIST_DEFAULT),
  unread: z.literal('true').optional(),
  flagged: z.literal('true').optional(),
});

export type MessageListParams = z.output<typeof MessageListParamsSchema>;

/** Whether a folder id names a role (`inbox`) rather than one folder. */
export function isFolderRole(folder: string): folder is MailFolderRole {
  return (MAIL_FOLDER_ROLES as readonly string[]).includes(folder);
}

// Definitions --------------------------------------------------------------------------------------

const PERMISSIONS = { read: null, write: 'read', send: 'write', share: 'send' } as const;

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
    [MAILBOX_OPERATIONS.send]: 'send',
  },
  messages: {
    en: {
      name: 'Mailbox',
      plural: 'Mailboxes',
      permissions: {
        read: {
          label: 'Read mail',
          description: 'See mailboxes, their folders and their messages.',
        },
        write: {
          label: 'Organize mail',
          description: 'Mark, move, file and delete messages, write drafts, manage folders.',
        },
        send: { label: 'Send mail', description: 'Send messages from these mailboxes.' },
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
        bulk: 'Change many messages',
        send: 'Send messages',
      },
    },
    fr: {
      name: 'Boîte mail',
      plural: 'Boîtes mail',
      permissions: {
        read: {
          label: 'Lire les mails',
          description: 'Voir les boîtes mail, leurs dossiers et leurs messages.',
        },
        write: {
          label: 'Organiser les mails',
          description:
            'Marquer, déplacer, classer et supprimer des messages, écrire des brouillons, gérer les dossiers.',
        },
        send: {
          label: 'Envoyer des mails',
          description: 'Envoyer des messages depuis ces boîtes.',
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
        bulk: 'Modifier plusieurs messages',
        send: 'Envoyer des messages',
      },
    },
  },
});

export const messageType = defineEntityType({
  id: MESSAGE_TYPE_ID,
  version: 1,
  parent: MAILBOX_TYPE_ID,
  titleFields: ['subject'],
  data: MessageSchema,
  permissions: PERMISSIONS,
  operations: {
    list: 'read',
    read: 'read',
    create: 'write',
    update: 'write',
    delete: 'write',
    [MESSAGE_OPERATIONS.body]: 'read',
    [MESSAGE_OPERATIONS.attachment]: 'read',
    [MESSAGE_OPERATIONS.raw]: 'read',
    [MESSAGE_OPERATIONS.send]: 'send',
  },
  messages: {
    en: {
      name: 'Message',
      plural: 'Messages',
      permissions: {
        read: { label: 'Read messages', description: 'See messages and their attachments.' },
        write: {
          label: 'Organize messages',
          description: 'Mark, move and delete messages, and write drafts.',
        },
        send: { label: 'Send messages', description: 'Send drafts.' },
        share: { label: 'Share messages', description: 'Share messages with other people.' },
      },
      operations: {
        list: 'List messages',
        read: 'View a message',
        create: 'Write drafts',
        update: 'Mark, move and edit messages',
        delete: 'Delete messages for good',
        body: 'Read a message',
        attachment: 'Open attachments',
        raw: 'Download messages',
        send: 'Send drafts',
      },
    },
    fr: {
      name: 'Message',
      plural: 'Messages',
      permissions: {
        read: {
          label: 'Lire les messages',
          description: 'Voir les messages et leurs pièces jointes.',
        },
        write: {
          label: 'Organiser les messages',
          description: 'Marquer, déplacer et supprimer des messages, et écrire des brouillons.',
        },
        send: { label: 'Envoyer des messages', description: 'Envoyer des brouillons.' },
        share: {
          label: 'Partager les messages',
          description: "Partager des messages avec d'autres personnes.",
        },
      },
      operations: {
        list: 'Lister les messages',
        read: 'Voir un message',
        create: 'Écrire des brouillons',
        update: 'Marquer, déplacer et modifier des messages',
        delete: 'Supprimer des messages définitivement',
        body: 'Lire un message',
        attachment: 'Ouvrir les pièces jointes',
        raw: 'Télécharger des messages',
        send: 'Envoyer des brouillons',
      },
    },
  },
});
