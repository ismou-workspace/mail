import { describe, expect, it } from 'vitest';
import {
  attachmentOf,
  authenticationOfHeader,
  messageIdsOf,
  snippetOf,
  summarize,
  unsubscribeOf,
} from '../../../src/modules/emails/email-parsing';

const raw = (lines: string[], body = 'Hi there') =>
  new TextEncoder().encode(`${lines.join('\r\n')}\r\n\r\n${body}\r\n`);

describe('what is read of an email', () => {
  it('lists the ids of References and In-Reply-To, bracketed or not', () => {
    expect(messageIdsOf('<a@x.test> <b@x.test>\r\n <c@x.test>')).toEqual([
      'a@x.test',
      'b@x.test',
      'c@x.test',
    ]);
    expect(messageIdsOf(['d@x.test', '<e@x.test>'])).toEqual(['d@x.test', 'e@x.test']);
    expect(messageIdsOf(undefined)).toEqual([]);
  });

  it('shows a long text on one line, cut with an ellipsis', () => {
    expect(snippetOf('  Hello\n\n  world \t!  ')).toBe('Hello world !');
    const snippet = snippetOf('word '.repeat(100));
    expect(snippet).toHaveLength(200);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('reads the sender’s authentication, an unknown result being none', () => {
    expect(
      authenticationOfHeader('mx.example.org; spf=pass smtp.mailfrom=a@x; dkim=FAIL; dmarc=weird'),
    ).toEqual({ spf: 'pass', dkim: 'fail', dmarc: 'none' });
    expect(authenticationOfHeader(undefined)).toBeNull();
  });

  it('chooses how to leave a list: one request, else an email, else the site', () => {
    const signed = { spf: 'none', dkim: 'pass', dmarc: 'none' } as const;
    const both = '<mailto:out@x.test>, <https://x.test/out>';
    const post = 'List-Unsubscribe=One-Click';
    expect(unsubscribeOf(both, post, signed)).toEqual({
      kind: 'one-click',
      url: 'https://x.test/out',
    });
    const byMail = { kind: 'email', url: 'mailto:out@x.test' };
    expect(unsubscribeOf(both, post, { ...signed, dkim: 'fail' })).toEqual(byMail);
    expect(unsubscribeOf(both, post, null)).toEqual(byMail);
    expect(unsubscribeOf(both, null, signed)).toEqual(byMail);
    expect(unsubscribeOf('<https://x.test/out>', null, signed)).toEqual({
      kind: 'web',
      url: 'https://x.test/out',
    });
    expect(unsubscribeOf('<http://x.test/out>', post, signed)).toBeNull();
    expect(unsubscribeOf(undefined, post, signed)).toBeNull();
  });

  it('summarizes headers: groups flattened, a sender kept only when it differs', async () => {
    const summary = await summarize(
      raw([
        'From: Ada <ada@example.com>',
        'Sender: ada@example.com',
        'To: Team: bob@example.com, "Carol C" <carol@example.com>;',
        'Cc: dave@example.com',
        'Subject: Plans',
        'Message-ID: <m1@example.com>',
        'In-Reply-To: <m0@example.com>',
        'References: <m-1@example.com> <m0@example.com>',
        'List-Unsubscribe: <https://example.com/out>',
      ]),
    );

    expect(summary).toMatchObject({
      messageId: 'm1@example.com',
      inReplyTo: 'm0@example.com',
      references: ['m-1@example.com', 'm0@example.com'],
      subject: 'Plans',
      from: { address: 'ada@example.com', name: 'Ada' },
      sender: null,
      to: [
        { address: 'bob@example.com', name: null },
        { address: 'carol@example.com', name: 'Carol C' },
      ],
      cc: [{ address: 'dave@example.com', name: null }],
      snippet: 'Hi there',
      listUnsubscribe: '<https://example.com/out>',
    });
  });

  it('reads the text of an HTML-only email, and the authentication of the first server', async () => {
    const summary = await summarize(
      raw(
        [
          'From: ada@example.com',
          'Authentication-Results: ours; spf=pass; dkim=pass; dmarc=pass',
          'Authentication-Results: theirs; spf=fail',
          'Content-Type: text/html; charset=utf-8',
        ],
        '<p>Hello <b>Bob</b></p>',
      ),
    );

    expect(summary.snippet).toContain('Hello Bob');
    expect(summary.authentication).toEqual({ spf: 'pass', dkim: 'pass', dmarc: 'pass' });
  });

  it('names attachments by their place, and answers none that is not there', async () => {
    const email = raw(
      ['From: ada@example.com', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"'],
      [
        '--b',
        'Content-Type: text/plain',
        '',
        'See attached',
        '--b',
        'Content-Type: text/plain; name="notes.txt"',
        'Content-Disposition: attachment; filename="notes.txt"',
        '',
        'remember',
        '--b',
        'Content-Type: image/png',
        'Content-Disposition: attachment',
        'Content-Transfer-Encoding: base64',
        '',
        'AAAA',
        '--b--',
      ].join('\r\n'),
    );

    const summary = await summarize(email);
    expect(summary.attachments.map(({ id, name, inline }) => ({ id, name, inline }))).toEqual([
      { id: '0', name: 'notes.txt', inline: false },
      { id: '1', name: 'image', inline: false },
    ]);
    expect((await attachmentOf(email, '0'))?.content.toString().trim()).toBe('remember');
    expect(await attachmentOf(email, '2')).toBeUndefined();
    expect(await attachmentOf(email, 'x')).toBeUndefined();
  });
});
