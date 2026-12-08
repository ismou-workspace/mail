import { platformTables } from '@ismou-workspace/app-server';

/* Every table of the mail app. Import as a namespace: `import * as schema`. */

export const { appKeys, appSessions, appSignInAttempts } = platformTables;
export { domains } from '../modules/domains/domain.entity';
export { emails, folders } from '../modules/emails/email.entity';
export { mailboxes } from '../modules/mailboxes/mailbox.entity';
export { outboundQueue, outboundRecipients, sendCounts } from '../modules/outbound/queue.entity';
export { preferences } from '../modules/preferences/preferences.entity';
export { serverSettings } from '../modules/settings/server-settings.entity';
