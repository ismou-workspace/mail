import { EMAIL_TYPE_ID, MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import { MAIL_LIVE_TOPICS } from '@ismou-workspace/mail-contracts/api';
import { describe, expect, it } from 'vitest';
import {
  ADMINISTRATION_KEY,
  administrationKeys,
} from '../src/features/administration/use-administration';
import { DOMAINS_KEY } from '../src/features/domains/use-domains';
import { emailQueryKeys } from '../src/features/emails/use-emails';
import { foldersQueryKey } from '../src/features/mailboxes/use-mailboxes';
import { LINKS_KEY } from '../src/features/settings/use-links';
import { CAPABILITIES_KEY, PREFERENCES_KEY } from '../src/features/settings/use-preferences';

const mailbox = { providerId: 'mail', ownerId: 'ada', id: 'm1' };

describe('query keys, as live updates refresh them', () => {
  it('put what comes from emails under their type', () => {
    for (const key of [
      emailQueryKeys.scopes,
      emailQueryKeys.scope({ mailbox: undefined, folder: 'inbox', search: '' }),
      emailQueryKeys.email({ providerId: 'mail', ownerId: 'ada', emailId: 'e1' }),
      emailQueryKeys.body('e1'),
      emailQueryKeys.palette('engines'),
    ]) {
      expect(key.slice(0, 2)).toEqual(['entities', EMAIL_TYPE_ID]);
    }
  });

  it('put what comes from mailboxes (folders, links) under their type', () => {
    expect(foldersQueryKey(mailbox).slice(0, 3)).toEqual(['entities', MAILBOX_TYPE_ID, 'folders']);
    expect(foldersQueryKey(undefined).slice(0, 2)).toEqual(['entities', MAILBOX_TYPE_ID]);
    expect(LINKS_KEY.slice(0, 2)).toEqual(['entities', MAILBOX_TYPE_ID]);
  });

  it('root the app’s own data in the topics its server reports', () => {
    expect(PREFERENCES_KEY[0]).toBe(MAIL_LIVE_TOPICS.preferences);
    expect(DOMAINS_KEY[0]).toBe(MAIL_LIVE_TOPICS.domains);
    expect(CAPABILITIES_KEY[0]).toBe(MAIL_LIVE_TOPICS.domains);
    expect(ADMINISTRATION_KEY).toEqual([MAIL_LIVE_TOPICS.administration]);
    for (const key of Object.values(administrationKeys)) {
      expect(key[0]).toBe(MAIL_LIVE_TOPICS.administration);
    }
  });
});
