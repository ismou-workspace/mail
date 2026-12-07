import { describe, expect, it } from 'vitest';
import {
  MailBulkChangeSchema,
  MailDraftInputSchema,
  MessageListParamsSchema,
  mailboxType,
  messageType,
} from '../src/mail.type.ts';

describe('the mail types', () => {
  it('share their permissions, so a mailbox share reaches its messages', () => {
    expect(mailboxType.permissions).toEqual(messageType.permissions);
    expect(messageType.parent).toBe(mailboxType.id);
    expect(mailboxType.permissions.share).toBe('send');
  });

  it('send with the send permission only', () => {
    expect(mailboxType.operations.send).toBe('send');
    expect(messageType.operations.send).toBe('send');
  });
});

describe('a draft', () => {
  it('needs a valid sender and recipients, and fills the rest', () => {
    const draft = MailDraftInputSchema.parse({
      from: 'ada@example.com',
      to: [{ address: 'bob@example.com' }],
    });

    expect(draft).toMatchObject({
      to: [{ address: 'bob@example.com', name: null }],
      cc: [],
      subject: '',
      html: '',
      replyTo: null,
      keepAttachments: [],
    });
    expect(MailDraftInputSchema.safeParse({ from: 'ada' }).success).toBe(false);
  });
});

describe('a list of messages', () => {
  it('takes 50 by default, at most 100', () => {
    expect(MessageListParamsSchema.parse({}).limit).toBe(50);
    expect(MessageListParamsSchema.safeParse({ limit: '500' }).success).toBe(false);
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
