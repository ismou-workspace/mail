import {
  CALENDAR_INVITATION_ACTIONS,
  CALENDAR_INVITATION_KINDS,
  CALENDAR_INVITATION_TYPE_ID,
  calendarInvitationType,
} from '@ismou-workspace/calendar-contracts';
import { contactType } from '@ismou-workspace/contacts-contracts';
import { APP_PROTOCOL_PATHS, type AppManifestDeclaration } from '@ismou-workspace/contracts';
import { driveItemType } from '@ismou-workspace/drive-contracts';
import { emailType, mailboxType, mailInvitationType } from '@ismou-workspace/mail-contracts';

export const mailManifest: AppManifestDeclaration = {
  id: 'mail',
  name: 'Mail',
  description: 'Mailboxes on your own domains, and every other one connected over IMAP.',
  tint: 'blue',
  goKey: 'm',
  settings: { scopes: ['account', 'administration'], place: 'apps' },
  opens: { mailto: '/compose' },
  search: '/search',
  commands: [
    {
      id: 'new-email',
      icon: 'pencil-simple',
      path: '/compose',
      shortcut: 'c',
      accepts: 'text',
      suits: 'email',
    },
    { id: 'starred', icon: 'star', path: '/starred' },
    { id: 'drafts', icon: 'note-pencil', path: '/drafts' },
    { id: 'scheduled', icon: 'clock', path: '/scheduled' },
  ],
  messages: {
    en: {
      commands: {
        'new-email': { label: 'New email', keywords: ['write', 'compose', 'send'] },
        starred: { label: 'Starred emails', keywords: ['star', 'follow'] },
        drafts: { label: 'Drafts', keywords: ['unfinished'] },
        scheduled: { label: 'Scheduled emails', keywords: ['later', 'send later'] },
      },
    },
    fr: {
      commands: {
        'new-email': { label: 'Nouveau mail', keywords: ['écrire', 'rédiger', 'envoyer'] },
        starred: { label: 'Mails suivis', keywords: ['étoile', 'suivi'] },
        drafts: { label: 'Brouillons', keywords: ['à finir'] },
        scheduled: { label: 'Mails programmés', keywords: ['plus tard', 'envoi'] },
      },
    },
  },
  // It provides mailboxes and emails, shows every provider's, and shares them; administrators
  // give the mailboxes it hosts to accounts of the directory. Recipients come from Contacts,
  // large files go through Drive, and Calendar's invitations leave from here.
  permissions: [
    'account:read',
    'directory:read',
    'mail.mailbox:read',
    'mail.mailbox:write',
    'mail.mailbox:send',
    'mail.mailbox:share',
    'mail.email:read',
    'mail.email:write',
    'mail.email:send',
    'contacts.contact:read',
    'contacts.contact:write',
    'drive.item:read',
    'drive.item:write',
    'drive.item:share',
    'calendar.invitation:read',
    'mail.invitation:read',
    'mail.invitation:respond',
  ],
  types: [
    mailboxType,
    emailType,
    mailInvitationType,
    contactType,
    driveItemType,
    calendarInvitationType,
  ],
  kinds: {
    [CALENDAR_INVITATION_TYPE_ID]: CALENDAR_INVITATION_KINDS.map((kind) => ({
      kind,
      icon: APP_PROTOCOL_PATHS.icon,
    })),
  },
  handles: {
    [CALENDAR_INVITATION_TYPE_ID]: {
      [CALENDAR_INVITATION_ACTIONS.send]: [...CALENDAR_INVITATION_KINDS],
    },
  },
};
