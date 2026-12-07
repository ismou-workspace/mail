import type { Entity } from '@ismou-workspace/contracts';
import type { Mailbox, Message } from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  composeHtml,
  draftInputOf,
  emptyCompose,
  forwardCompose,
  type QuoteTexts,
  replyCompose,
} from '../src/features/composer/compose';
import { formatRecipients, parseRecipients } from '../src/features/composer/recipients';
import { mergePages, nextPageBefore } from '../src/features/messages/use-messages';
import { prepareHtml } from '../src/features/reader/message-html';

const access = { permissions: ['read', 'write', 'send', 'share'], via: null } as never;

const mailbox: Entity<Mailbox> = {
  type: 'mail.mailbox',
  providerId: 'mail',
  ownerId: 'ada',
  id: 'box',
  parent: null,
  url: null,
  createdAt: null,
  updatedAt: null,
  access,
  data: {
    address: 'ada@example.org',
    name: 'Ada',
    source: 'hosted',
    aliases: [{ address: 'contact@example.org', name: null }],
    signature: null,
    capabilities: {
      labels: false,
      manageFolders: true,
      deleteForever: true,
      send: true,
      scheduledSend: true,
      threads: true,
    },
    status: { state: 'ok', message: null },
    unread: 0,
    quota: null,
  },
};

function message(
  id: string,
  date: string,
  data: Partial<Message> = {},
  providerId = 'mail',
): Entity<Message> {
  return {
    type: 'mail.message',
    providerId,
    ownerId: 'ada',
    id,
    parent: null,
    url: null,
    createdAt: null,
    updatedAt: null,
    access,
    data: {
      mailboxId: 'box',
      folders: ['inbox'],
      threadId: null,
      messageId: null,
      inReplyTo: null,
      references: [],
      subject: 'Hello',
      from: { address: 'grace@example.com', name: 'Grace' },
      sender: null,
      replyTo: [],
      to: [{ address: 'contact@example.org', name: null }],
      cc: [
        { address: 'ada@example.org', name: null },
        { address: 'alan@example.com', name: 'Alan' },
      ],
      bcc: [],
      date,
      snippet: '',
      size: null,
      seen: false,
      flagged: false,
      answered: false,
      draft: false,
      attachments: [],
      authentication: null,
      sentBy: null,
      scheduledAt: null,
      unsubscribe: null,
      ...data,
    },
  };
}

const texts: QuoteTexts = {
  wrote: (date, who) => `On ${date}, ${who} wrote:`,
  forwarded: '-- Forwarded --',
  from: 'From',
  date: 'Date',
  subject: 'Subject',
  to: 'To',
  formatDate: (iso) => iso,
};

describe('recipients', () => {
  it('reads names, quoted names with commas, and keeps each address once', () => {
    const parsed = parseRecipients(
      'Ada Lovelace <ada@example.org>, "Hopper, Grace" <grace@example.com>; ada@example.org\nnot an address',
    );
    expect(parsed.addresses).toEqual([
      { address: 'ada@example.org', name: 'Ada Lovelace' },
      { address: 'grace@example.com', name: 'Hopper, Grace' },
    ]);
    expect(parsed.invalid).toEqual(['not an address']);
    expect(formatRecipients(parsed.addresses)).toBe(
      'Ada Lovelace <ada@example.org>, "Hopper, Grace" <grace@example.com>',
    );
  });
});

describe('composing', () => {
  it('answers everyone but the mailbox itself, from the address it was written to', () => {
    const reply = replyCompose(
      {
        mailbox,
        message: message('m1', '2026-12-01T10:00:00Z'),
        body: { html: null, text: 'Hi' },
        texts,
      },
      true,
    );
    expect(reply.from).toBe('contact@example.org');
    expect(reply.to).toBe('Grace <grace@example.com>');
    expect(reply.cc).toBe('Alan <alan@example.com>');
    expect(reply.subject).toBe('Re: Hello');
    expect(reply.replyTo).toBe('m1');
    expect(reply.quote).toContain('Grace wrote:');
  });

  it('forwards with its files, and says when a recipient is missing or wrong', () => {
    const forwarded = forwardCompose({
      mailbox,
      message: message('m1', '2026-12-01T10:00:00Z', {
        subject: 'Fwd: Report',
        attachments: [
          {
            id: 'a1',
            name: 'report.pdf',
            contentType: 'application/pdf',
            size: 10,
            inline: false,
            contentId: null,
          },
          {
            id: 'a2',
            name: 'logo.png',
            contentType: 'image/png',
            size: 10,
            inline: true,
            contentId: 'logo',
          },
        ],
      }),
      body: { html: null, text: 'See attached' },
      texts,
    });
    expect(forwarded.subject).toBe('Fwd: Report');
    expect(forwarded.keep.map((attachment) => attachment.id)).toEqual(['a1']);
    expect(draftInputOf(forwarded, null).problem).toEqual({ field: 'none' });
    expect(draftInputOf({ ...forwarded, to: 'nope' }, null).problem).toEqual({
      field: 'to',
      invalid: ['nope'],
    });
  });

  it('writes the text as HTML, then the signature, then the quote', () => {
    const html = composeHtml(
      {
        ...emptyCompose(mailbox),
        text: 'Hello <you>\n\nBye',
        quote: '<blockquote>old</blockquote>',
      },
      '<b>Ada</b>',
    );
    expect(html).toBe(
      '<div>Hello &lt;you&gt;</div><div><br></div><div>Bye</div><br><div>-- </div><b>Ada</b><br><blockquote>old</blockquote>',
    );
  });
});

describe('message pages', () => {
  it('starts the next page where no provider skips a message, and merges them once', () => {
    const full = Array.from({ length: 50 }, (_, index) =>
      message(`a${index}`, new Date(Date.UTC(2026, 11, 1, 0, 0, 0) - index * 60_000).toISOString()),
    );
    const other = [message('b1', '2026-11-30T23:00:00.000Z', {}, 'google')];
    expect(nextPageBefore({ entities: [...full, ...other] })).toBe(full[49]?.data.date);
    expect(nextPageBefore({ entities: other })).toBeUndefined();
    const merged = mergePages([
      { entities: [full[1], full[0]] as never },
      { entities: [full[0]] as never },
    ]);
    expect(merged.map((item) => item.id)).toEqual(['a0', 'a1']);
  });
});

describe('the sender’s HTML', () => {
  it('drops scripts and handlers, holds back remote pictures, shows its own', () => {
    const prepared = prepareHtml(
      '<p onclick="steal()">Hi</p><script>steal()</script><img src="https://tracker.test/p.gif"><img src="cid:logo"><a href="javascript:steal()">x</a><a href="https://example.com">y</a>',
      {
        remote: false,
        origin: 'https://mail.test',
        remoteUrl: (url) => `https://mail.test/image?url=${url}`,
        inline: (id) => (id === 'logo' ? 'https://mail.test/logo' : undefined),
      },
    );
    expect(prepared.blocked).toBe(1);
    expect(prepared.html).not.toContain('steal');
    expect(prepared.html).not.toContain('tracker.test');
    expect(prepared.html).toContain('src="https://mail.test/logo"');
    expect(prepared.html).toContain('target="_blank"');
    expect(prepared.html).toContain("default-src 'none'");
  });
});
