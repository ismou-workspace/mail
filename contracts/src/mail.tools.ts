import type { ToolMessages } from '@ismou-workspace/contracts';
import { z } from 'zod';
import { MAIL_MAX_EMAIL_BYTES, MAIL_RECIPIENTS_MAX } from './mail-limits.ts';

/*
 * The tools of `mail.email` and `mail.mailbox` (one `mail` namespace: names are unique across
 * both). What a call acts on (`ref`, the mailbox written from) is the call's own. Deleting for
 * good, emptying the trash and sharing have no tool.
 */

const addresses = z.array(z.email().max(320)).max(MAIL_RECIPIENTS_MAX).default([]);

const at = z.iso
  .datetime({ offset: true })
  .nullable()
  .default(null)
  .describe('When to send it (ISO 8601). Null: now, after the time the person has to undo.');

const text = z
  .string()
  .max(MAIL_MAX_EMAIL_BYTES)
  .describe('Plain text: a blank line starts a paragraph. Neither Markdown nor HTML.');

/** An email in plain words: the sender and the HTML are filled in from it. */
export const MailWriteInputSchema = z.object({
  to: addresses.describe('The addresses it goes to.'),
  cc: addresses,
  bcc: addresses,
  subject: z.string().max(1000).default(''),
  text: text.default(''),
  from: z
    .email()
    .max(320)
    .optional()
    .describe('One of the mailbox’s aliases to send from; left out, its own address.'),
  replyTo: z
    .string()
    .nullable()
    .default(null)
    .describe('The id of an email of this mailbox it answers; null for a new conversation.'),
});

export type MailWriteInput = z.input<typeof MailWriteInputSchema>;

export const MailSendInputSchema = MailWriteInputSchema.extend({ at });

export type MailSendInput = z.input<typeof MailSendInputSchema>;

export const MailReplyToolSchema = z.object({
  text: text.min(1),
  all: z.boolean().default(false).describe('To everyone, rather than to the sender alone.'),
  at,
});

export const MailSendDraftToolSchema = z.object({ at });

export const MailMarkReadToolSchema = z.object({ read: z.boolean() });

export const MailStarToolSchema = z.object({ starred: z.boolean() });

export const MailMoveToolSchema = z.object({
  folder: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('inbox, spam or archive, or a folder’s path such as Work/Invoices.'),
});

export const MailFolderToolSchema = z.object({ name: z.string().trim().min(1).max(200) });

/** `cancel_send`, `archive`, `trash`, `restore` and `unsubscribe` say nothing more. */
export const MailNoInputToolSchema = z.object({});

const written = {
  target: 'parent',
  preview: {
    shape: 'message',
    from: { field: 'from' },
    to: { field: 'to' },
    subject: { field: 'subject' },
    excerpt: { field: 'text' },
  },
  files: { min: 0, max: 10 },
} as const;

const onEmail = { target: 'entity', permission: 'write', effect: 'change' } as const;

export const MAIL_EMAIL_TOOLS = {
  write_draft: {
    ...written,
    description: 'Writes a draft in a mailbox. Sends nothing.',
    input: MailWriteInputSchema,
    permission: 'write',
    effect: 'change',
  },
  send: {
    ...written,
    description: 'Writes and sends a new email from a mailbox.',
    input: MailSendInputSchema,
    permission: 'send',
    effect: 'send',
    editWith: 'write_draft',
  },
  reply: {
    description:
      'Replies to an email, quoted and in its conversation. Prefer it to `send` to answer one.',
    input: MailReplyToolSchema,
    target: 'entity',
    permission: 'send',
    effect: 'send',
  },
  send_draft: {
    description: 'Sends an existing draft as it is.',
    input: MailSendDraftToolSchema,
    target: 'entity',
    permission: 'send',
    effect: 'send',
  },
  cancel_send: {
    ...onEmail,
    description: 'Stops an email that has not left yet: it is a draft again.',
    input: MailNoInputToolSchema,
    permission: 'send',
  },
  mark_read: {
    ...onEmail,
    description: 'Marks an email as read or unread.',
    input: MailMarkReadToolSchema,
  },
  star: {
    ...onEmail,
    description: 'Stars an email, or removes its star.',
    input: MailStarToolSchema,
  },
  move: {
    ...onEmail,
    description: 'Moves an email to a folder, made when missing.',
    input: MailMoveToolSchema,
  },
  archive: { ...onEmail, description: 'Archives an email.', input: MailNoInputToolSchema },
  trash: {
    ...onEmail,
    description: 'Puts an email in the trash.',
    input: MailNoInputToolSchema,
    effect: 'trash',
  },
  restore: {
    ...onEmail,
    description: 'Takes an email out of the trash.',
    input: MailNoInputToolSchema,
  },
  unsubscribe: {
    description:
      'Unsubscribes from the list an email came from, when an email or one request does it.',
    input: MailNoInputToolSchema,
    target: 'entity',
    permission: 'send',
    effect: 'send',
  },
} as const;

export const MAIL_MAILBOX_TOOLS = {
  create_folder: {
    description: 'Creates a folder in a mailbox.',
    input: MailFolderToolSchema,
    target: 'entity',
    permission: 'write',
    effect: 'change',
  },
  delete_folder: {
    description: 'Deletes a folder of a mailbox; its emails go to the trash.',
    input: MailFolderToolSchema,
    target: 'entity',
    permission: 'write',
    effect: 'trash',
  },
} as const;

interface Words<Tools> {
  tools: Record<keyof Tools, ToolMessages>;
  fields: Record<string, string>;
}

export const MAIL_EMAIL_TOOL_MESSAGES: Record<'en' | 'fr', Words<typeof MAIL_EMAIL_TOOLS>> = {
  en: {
    tools: {
      write_draft: { name: 'Write drafts', done: 'Wrote the draft “{title}”' },
      send: { name: 'Send emails', done: 'Sent “{title}”' },
      reply: { name: 'Reply to emails', done: 'Replied to “{title}”' },
      send_draft: { name: 'Send drafts', done: 'Sent “{title}”' },
      cancel_send: { name: 'Cancel a sending', done: 'Cancelled the sending of “{title}”' },
      mark_read: { name: 'Mark as read or unread', done: 'Marked “{title}”' },
      star: { name: 'Star emails', done: 'Changed the star of “{title}”' },
      move: { name: 'Move emails', done: 'Moved “{title}”' },
      archive: { name: 'Archive emails', done: 'Archived “{title}”' },
      trash: { name: 'Move emails to Trash', done: 'Moved “{title}” to Trash' },
      restore: { name: 'Restore emails', done: 'Restored “{title}”' },
      unsubscribe: { name: 'Unsubscribe from lists', done: 'Unsubscribed through “{title}”' },
    },
    fields: {
      to: 'To',
      cc: 'Cc',
      bcc: 'Bcc',
      subject: 'Subject',
      text: 'Message',
      from: 'From',
      replyTo: 'In reply to',
      at: 'Sends',
      all: 'Reply to all',
      read: 'Read',
      starred: 'Starred',
      folder: 'Folder',
    },
  },
  fr: {
    tools: {
      write_draft: { name: 'Écrire des brouillons', done: 'Brouillon « {title} » écrit' },
      send: { name: 'Envoyer des mails', done: '« {title} » envoyé' },
      reply: { name: 'Répondre aux mails', done: 'Réponse envoyée à « {title} »' },
      send_draft: { name: 'Envoyer des brouillons', done: '« {title} » envoyé' },
      cancel_send: { name: 'Annuler un envoi', done: 'Envoi de « {title} » annulé' },
      mark_read: { name: 'Marquer lu ou non lu', done: '« {title} » marqué' },
      star: { name: 'Suivre des mails', done: 'Suivi de « {title} » changé' },
      move: { name: 'Déplacer des mails', done: '« {title} » déplacé' },
      archive: { name: 'Archiver des mails', done: '« {title} » archivé' },
      trash: { name: 'Jeter des mails', done: '« {title} » mis à la corbeille' },
      restore: { name: 'Restaurer des mails', done: '« {title} » restauré' },
      unsubscribe: {
        name: 'Se désinscrire de listes',
        done: 'Désinscription par « {title} »',
      },
    },
    fields: {
      to: 'À',
      cc: 'Cc',
      bcc: 'Cci',
      subject: 'Objet',
      text: 'Message',
      from: 'De',
      replyTo: 'En réponse à',
      at: 'Envoi',
      all: 'Répondre à tous',
      read: 'Lu',
      starred: 'Suivi',
      folder: 'Dossier',
    },
  },
};

export const MAIL_MAILBOX_TOOL_MESSAGES: Record<'en' | 'fr', Words<typeof MAIL_MAILBOX_TOOLS>> = {
  en: {
    tools: {
      create_folder: { name: 'Create folders', done: 'Created a folder in {title}' },
      delete_folder: { name: 'Delete folders', done: 'Deleted a folder of {title}' },
    },
    fields: { name: 'Folder name' },
  },
  fr: {
    tools: {
      create_folder: { name: 'Créer des dossiers', done: 'Dossier créé dans {title}' },
      delete_folder: { name: 'Supprimer des dossiers', done: 'Dossier supprimé de {title}' },
    },
    fields: { name: 'Nom du dossier' },
  },
};
