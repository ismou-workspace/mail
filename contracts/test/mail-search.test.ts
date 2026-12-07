import { describe, expect, it } from 'vitest';
import { isEmptyMailSearch, mailSearchOf } from '../src/mail-search.ts';

describe('a mail search', () => {
  it('reads words, phrases and operators', () => {
    const search = mailSearchOf(
      'invoice "due date" from:ada to:bob@example.com subject:march has:attachment is:unread in:Inbox after:2026/01/31 before:2026-12-01 -spam',
    );

    expect(search).toEqual({
      words: ['invoice', 'due date'],
      excluded: ['spam'],
      from: ['ada'],
      to: ['bob@example.com'],
      subject: ['march'],
      hasAttachment: true,
      unread: true,
      flagged: undefined,
      folder: 'inbox',
      after: '2026-01-31',
      before: '2026-12-01',
    });
  });

  it('reads read and starred, negated or not', () => {
    expect(mailSearchOf('is:read is:starred')).toMatchObject({ unread: false, flagged: true });
    expect(mailSearchOf('-is:unread -is:starred')).toMatchObject({ unread: false, flagged: false });
  });

  it('searches what it does not know as words', () => {
    const search = mailSearchOf('label:work after:yesterday http://x.test');

    expect(search.words).toEqual(['label:work', 'after:yesterday', 'http://x.test']);
    expect(search.after).toBeUndefined();
  });

  it('knows an empty search', () => {
    expect(isEmptyMailSearch(mailSearchOf('   '))).toBe(true);
    expect(isEmptyMailSearch(mailSearchOf('is:starred'))).toBe(false);
  });
});
