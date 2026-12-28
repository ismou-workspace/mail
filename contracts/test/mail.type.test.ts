import {
  EntityTypeDefinitionSchema,
  levelPermissions,
  manifestProblems,
  modelToolName,
  resolveToolPreview,
  resolveView,
} from '@ismou-workspace/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MAIL_PREFERENCES } from '../src/api/index.ts';
import {
  EmailListParamsSchema,
  EmailSchema,
  emailType,
  MailBulkChangeSchema,
  MailPreferencesChangeSchema,
  MailPreferencesSchema,
  mailboxType,
  mailInvitationType,
} from '../src/index.ts';

const types = [mailboxType, emailType, mailInvitationType];

const email = (changes: object) => ({
  id: 'e1',
  type: emailType.id,
  providerId: 'mail',
  ownerId: 'ada',
  updatedAt: '2026-03-02T10:00:00Z',
  access: { permissions: ['read'], via: null },
  data: {
    mailboxId: 'm1',
    folders: ['inbox'],
    threadId: null,
    messageId: null,
    inReplyTo: null,
    subject: 'Minutes',
    from: { address: 'grace@example.com', name: 'Grace Hopper' },
    date: '2026-03-02T10:00:00Z',
    snippet: 'Here they are.',
    size: 10,
    unread: true,
    flagged: false,
    answered: false,
    draft: false,
    ...changes,
  },
});

describe('the mail types', () => {
  it('are valid definitions an app can provide', () => {
    for (const type of types) expect(EntityTypeDefinitionSchema.parse(type)).toEqual(type);
    const provides = Object.fromEntries(
      types.map((type) => [
        type.id,
        { operations: ['list', 'read'], tools: Object.keys(type.tools ?? {}) },
      ]),
    );
    expect(manifestProblems({ permissions: [], types, provides })).toEqual([]);
  });

  it('share their permissions, so a mailbox share reaches its emails', () => {
    expect(mailboxType.permissions).toEqual(emailType.permissions);
    expect(emailType.parent).toBe(mailboxType.id);
    expect(mailboxType.permissions.share).toBe('send');
  });

  it('let a mailbox be organized without being sent from, and never an email be sent from', () => {
    expect(levelPermissions(mailboxType, 'organize')).toEqual(['read', 'write']);
    expect(levelPermissions(mailboxType, 'manage')).toEqual(['read', 'write', 'send', 'share']);
    expect(emailType.levels?.flatMap((level) => level.permissions)).not.toContain('send');
  });

  it('give the model each tool once under `mail`, none destroying', () => {
    const names = [emailType, mailboxType].flatMap((type) =>
      Object.keys(type.tools).map((tool) => modelToolName(type.id, tool)),
    );
    expect(new Set(names).size).toBe(14);
    for (const type of [emailType, mailboxType]) {
      expect(Object.values(type.tools).map((tool) => tool.effect)).not.toContain('destroy');
    }
  });

  it('say every tool and operation in both languages', () => {
    for (const type of types) {
      for (const locale of ['en', 'fr'] as const) {
        const messages = type.messages[locale];
        expect(Object.keys(messages?.tools ?? {})).toEqual(Object.keys(type.tools ?? {}));
        expect(Object.keys(messages?.operations ?? {}).sort()).toEqual(
          Object.keys(type.operations).sort(),
        );
      }
    }
  });

  it('take no id in an input, the call naming what it acts on', () => {
    expect(emailType.tools.reply?.input).toMatchObject({ required: ['text'] });
    expect(emailType.tools.send?.editWith).toBe('write_draft');
    expect(emailType.tools.send?.files).toEqual({ min: 0, max: 10 });
  });
});

describe('an email', () => {
  const view = (changes: object) => resolveView(emailType, email(changes), 'en');

  it('shows who it is from, its subject and whether it is unread', () => {
    expect(view({})).toMatchObject({
      shape: 'message',
      from: 'Grace Hopper',
      subject: 'Minutes',
      unread: true,
    });
  });

  it('says so when it has neither sender nor subject, as a new draft', () => {
    expect(view({ from: null, subject: '', draft: true })).toMatchObject({
      from: 'Unknown sender',
      subject: '(no subject)',
    });
  });

  it('is shown before being sent from what the tool is given', () => {
    expect(
      resolveToolPreview(emailType, 'send', { subject: 'Hello', text: 'Hi' }, 'en'),
    ).toMatchObject({ shape: 'message', subject: 'Hello', excerpt: 'Hi' });
  });

  it('defaults to nothing pending', () => {
    expect(EmailSchema.parse(email({}).data)).toMatchObject({
      sending: null,
      delivery: null,
      needsReply: false,
      invitation: false,
      unsubscribe: null,
    });
  });
});

describe('the list parameters', () => {
  it('read addresses apart, lower case, 20 at most', () => {
    expect(EmailListParamsSchema.parse({ with: 'Ada@x.test, b@x.test' }).with).toEqual([
      'ada@x.test',
      'b@x.test',
    ]);
    const many = Array.from({ length: 21 }, (_, i) => `a${i}@x.test`).join(',');
    expect(EmailListParamsSchema.safeParse({ with: many }).success).toBe(false);
  });
});

describe('a bulk change', () => {
  it('names its folder when it moves, not when it restores', () => {
    expect(MailBulkChangeSchema.safeParse({ ids: ['a'], action: 'move' }).success).toBe(false);
    expect(MailBulkChangeSchema.safeParse({ ids: ['a'], action: 'restore' }).success).toBe(true);
  });
});

describe('the preferences', () => {
  it('start from valid values', () => {
    expect(MailPreferencesSchema.parse(DEFAULT_MAIL_PREFERENCES)).toEqual(DEFAULT_MAIL_PREFERENCES);
  });

  it('take a sender or a whole domain, lower case', () => {
    expect(MailPreferencesChangeSchema.parse({ blockedSenders: { add: '@Spam.test' } })).toEqual({
      blockedSenders: { add: '@spam.test' },
    });
    expect(MailPreferencesChangeSchema.safeParse({ imageSenders: { add: 'nobody' } }).success).toBe(
      false,
    );
  });
});
