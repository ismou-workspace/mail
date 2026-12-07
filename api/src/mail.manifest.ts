import type { AppManifestDeclaration } from '@ismou-workspace/contracts';
import { mailboxType, messageType } from '@ismou-workspace/mail-contracts';

export const mailManifest: AppManifestDeclaration = {
  id: 'mail',
  name: 'Mail',
  description:
    'Mailboxes on your own domains, and every other one linked over IMAP or through Gmail.',
  // It provides mailboxes and messages, shows every provider's, and shares them; administrators
  // give the mailboxes it hosts to accounts of the directory.
  permissions: [
    'account:read',
    'directory:read',
    'mail.mailbox:read',
    'mail.mailbox:write',
    'mail.mailbox:send',
    'mail.mailbox:share',
    'mail.message:read',
    'mail.message:write',
    'mail.message:send',
  ],
  types: [mailboxType, messageType],
};
