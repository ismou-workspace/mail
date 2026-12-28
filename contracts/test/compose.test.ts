import { describe, expect, it } from 'vitest';
import { MailDraftInputSchema } from '../src/mail.type.ts';
import { composeEmail } from '../src/mime/compose.ts';

const draft = MailDraftInputSchema.parse({
  from: 'ada@example.com',
  to: [{ address: 'Bob@Example.com', name: 'Bob' }],
  bcc: [{ address: 'carol@example.com' }],
  subject: 'Hello',
  html: '<p>Hi <b>Bob</b></p>',
});

describe('composing an email', () => {
  it('writes HTML and text, threads a reply, and leaves Bcc out of what is sent', async () => {
    const email = await composeEmail({
      draft,
      fromName: 'Ada',
      replyHeaders: { messageId: 'b@example.com', references: ['a@example.com'] },
      attachments: [
        { name: 'notes.txt', contentType: 'text/plain', content: new TextEncoder().encode('x') },
      ],
      messageIdHost: 'example.com',
    });
    const raw = email.raw.toString('utf8');

    expect(email.messageId).toMatch(/@example\.com$/);
    expect(raw).toContain('From: Ada <ada@example.com>');
    expect(raw).toContain('In-Reply-To: <b@example.com>');
    expect(raw).toContain('References: <a@example.com> <b@example.com>');
    expect(raw).toContain('text/plain');
    expect(raw).toContain('text/html');
    expect(raw).toContain('notes.txt');
    expect(raw).not.toContain('Bcc:');
    expect(email.envelope).toEqual({
      from: 'ada@example.com',
      to: ['bob@example.com', 'carol@example.com'],
    });
  });

  it('keeps Bcc in the sender’s own copy', async () => {
    const email = await composeEmail({
      draft,
      fromName: null,
      messageIdHost: 'x.test',
      keepBcc: true,
    });

    expect(email.raw.toString('utf8')).toContain('Bcc: carol@example.com');
  });

  it('carries an invitation the calendars read, with its method', async () => {
    const email = await composeEmail({
      draft,
      fromName: null,
      messageIdHost: 'example.com',
      calendar: { method: 'REQUEST', content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' },
    });

    expect(email.raw.toString('utf8')).toMatch(/text\/calendar;[^\n]*method=REQUEST/);
  });
});
