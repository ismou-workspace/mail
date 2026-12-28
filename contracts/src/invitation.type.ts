import { defineEntityType } from '@ismou-workspace/contracts';
import { z } from 'zod';

/*
 * `mail.invitation`: the calendar part of an email, its id the email's. Whoever keeps calendars
 * handles its actions, each answering what the card then shows (`InvitationState`).
 */

export const MAIL_INVITATION_TYPE_ID = 'mail.invitation';

export const MailInvitationSchema = z.object({
  /** Who the email is from. */
  from: z.email().nullable(),
  /** The mailbox's address and aliases: which guest is "me". */
  addresses: z.array(z.email()).max(50),
  /** DMARC passed, or a DKIM signature aligned with `from`. */
  authenticated: z.boolean(),
  /** A new invitation may be filed without being asked. */
  autoFile: z.boolean(),
});

export type MailInvitation = z.infer<typeof MailInvitationSchema>;

export const INVITATION_METHODS = ['REQUEST', 'REPLY', 'CANCEL', 'PUBLISH'] as const;

export const INVITATION_STATUSES = [
  'new',
  'current',
  'changed',
  'outdated',
  'cancelled',
  'applied',
  'unreadable',
] as const;

export const INVITATION_ANSWERS = ['needs-action', 'accepted', 'tentative', 'declined'] as const;

const instant = z.iso.datetime({ offset: true }).nullable();

export const InvitationStateSchema = z.object({
  /** `false`: the calendar neither has the event nor the address invited. */
  known: z.boolean(),
  method: z.enum(INVITATION_METHODS),
  status: z.enum(INVITATION_STATUSES),
  title: z.string(),
  start: instant,
  end: instant,
  allDay: z.boolean(),
  timeZone: z.string().nullable(),
  location: z.string().nullable(),
  repeats: z.boolean(),
  /** The events the file holds: several of different `UID`s are added together. */
  count: z.int().min(1).default(1),
  organizer: z.string().nullable(),
  guests: z.array(z.string()).max(50),
  answer: z.enum(INVITATION_ANSWERS).nullable(),
  /** A reply: who answered. */
  replier: z.string().nullable(),
  /** `sender` isn't the organizer; `unverified`: the sender isn't authenticated. */
  warning: z.enum(['sender', 'unverified']).nullable(),
  /** The event's page. */
  url: z.url().nullable(),
});

export type InvitationState = z.infer<typeof InvitationStateSchema>;

export const MAIL_INVITATION_KINDS = ['invitation'] as const;

export const MAIL_INVITATION_OPERATIONS = {
  /** GET → the part's bytes (`text/calendar`), as an attachment. */
  ics: 'ics',
} as const;

/** Each is handled by a server and answers `InvitationState`. */
export const MAIL_INVITATION_ACTIONS = {
  /** What to show; changes nothing. */
  look: 'look',
  /** Applies what may be applied without being asked. */
  process: 'process',
  accept: 'accept',
  tentative: 'tentative',
  decline: 'decline',
  /** Files or applies it, as the person asked. */
  add: 'add',
} as const;

const seen = { permission: 'read', target: 'server' } as const;
const answering = { permission: 'respond', target: 'server' } as const;

export const mailInvitationType = defineEntityType({
  id: MAIL_INVITATION_TYPE_ID,
  version: 1,
  parent: null,
  titleFields: ['from'],
  data: MailInvitationSchema,
  permissions: { read: null, respond: 'read', share: 'read' },
  operations: { list: 'read', read: 'read', [MAIL_INVITATION_OPERATIONS.ics]: 'read' },
  kinds: [...MAIL_INVITATION_KINDS],
  actions: {
    look: seen,
    process: seen,
    accept: answering,
    tentative: answering,
    decline: answering,
    add: answering,
  },
  messages: {
    en: {
      name: 'Invitation',
      plural: 'Invitations',
      permissions: {
        read: {
          label: 'See invitations in emails',
          description: 'Read the calendar invitations received by email.',
        },
        respond: {
          label: 'Answer them',
          description: 'Accept or decline them, and add them to a calendar.',
        },
        share: { label: 'Share invitations', description: 'Invitations are not shared.' },
      },
      operations: {
        list: 'List invitations',
        read: 'View an invitation',
        ics: 'Download an invitation',
      },
      kinds: { invitation: 'Invitation' },
      actions: {
        look: 'Show',
        process: 'Apply',
        accept: 'Accept',
        tentative: 'Maybe',
        decline: 'Decline',
        add: 'Add to calendar',
      },
    },
    fr: {
      name: 'Invitation',
      plural: 'Invitations',
      permissions: {
        read: {
          label: 'Voir les invitations reçues par e-mail',
          description: 'Lire les invitations d’agenda reçues par e-mail.',
        },
        respond: {
          label: 'Y répondre',
          description: 'Les accepter ou les refuser, et les ajouter à un agenda.',
        },
        share: {
          label: 'Partager les invitations',
          description: 'Les invitations ne se partagent pas.',
        },
      },
      operations: {
        list: 'Lister les invitations',
        read: 'Voir une invitation',
        ics: 'Télécharger une invitation',
      },
      kinds: { invitation: 'Invitation' },
      actions: {
        look: 'Afficher',
        process: 'Appliquer',
        accept: 'Accepter',
        tentative: 'Peut-être',
        decline: 'Refuser',
        add: 'Ajouter à l’agenda',
      },
    },
  },
});
