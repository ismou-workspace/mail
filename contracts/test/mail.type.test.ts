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

describe('the mailbox’s plain-words operations', () => {
  it('give the JSON Schema of their input, and need the permission of what they do', () => {
    expect(mailboxType.operations['write-draft']).toBe('write');
    expect(mailboxType.operations['send-message']).toBe('send');
    expect(mailboxType.inputs?.['send-message']).toMatchObject({
      type: 'object',
      properties: {
        to: { type: 'array' },
        text: { type: 'string', description: expect.stringContaining('Plain text') },
        at: { description: expect.stringContaining('ISO 8601') },
      },
    });
  });
});

describe('an email’s send operation', () => {
  it('gives the JSON Schema of its request, when to send', () => {
    expect(emailType.inputs?.send).toMatchObject({ type: 'object', properties: { at: {} } });
  });
});
