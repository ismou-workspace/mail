import { describe, expect, it } from 'vitest';
import { emailType, MailBulkChangeSchema, mailboxType } from '../src/mail.type.ts';

describe('the mail types', () => {
  it('share their permissions, so a mailbox share reaches its emails', () => {
    expect(mailboxType.permissions).toEqual(emailType.permissions);
    expect(emailType.parent).toBe(mailboxType.id);
    expect(mailboxType.permissions.share).toBe('send');
  });
});

describe('a bulk change', () => {
  it('names its folder when it moves', () => {
    expect(MailBulkChangeSchema.safeParse({ ids: ['a'], action: 'move' }).success).toBe(false);
    expect(
      MailBulkChangeSchema.safeParse({ ids: ['a'], action: 'move', folder: 'f' }).success,
    ).toBe(true);
  });
});
