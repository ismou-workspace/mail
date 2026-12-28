import { describe, expect, it } from 'vitest';
import { formatMailSearch, isEmptyMailSearch, mailSearchOf } from '../src/mail-search.ts';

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

  it('reads the French operators, with accents or without', () => {
    const search = mailSearchOf(
      'de:ada à:bob objet:mars avec:pièce est:non-lu dans:réception après:31/01/2026 avant:2026-12-01',
    );

    expect(search).toMatchObject({
      words: [],
      from: ['ada'],
      to: ['bob'],
      subject: ['mars'],
      hasAttachment: true,
      unread: true,
      folder: 'inbox',
      after: '2026-01-31',
      before: '2026-12-01',
    });
    expect(mailSearchOf('a:bob apres:2026/01/31 avec:pj est:suivi dans:ENVOYES')).toMatchObject({
      to: ['bob'],
      after: '2026-01-31',
      hasAttachment: true,
      flagged: true,
      folder: 'sent',
    });
  });

  it('keeps a folder’s path as written, and knows everywhere', () => {
    expect(mailSearchOf('in:Work/Invoices').folder).toBe('Work/Invoices');
    expect(mailSearchOf('dans:partout').folder).toBe('anywhere');
    expect(mailSearchOf('in:anywhere').folder).toBe('anywhere');
  });

  it.each(['en', 'fr'] as const)('reads back what it wrote in %s', (locale) => {
    const search = mailSearchOf(
      'invoice "due date" "a:b" -spam -"old news" from:ada to:"Bob B" subject:march has:attachment is:read -is:starred in:"My folder/2026" after:2026-01-31 before:2026-12-01',
    );

    expect(mailSearchOf(formatMailSearch(search, locale))).toEqual(search);
    const role = mailSearchOf('is:unread is:starred in:trash');
    expect(mailSearchOf(formatMailSearch(role, locale))).toEqual(role);
  });

  it('writes in the language asked', () => {
    const search = mailSearchOf('from:ada has:attachment in:spam');

    expect(formatMailSearch(search, 'en')).toBe('from:ada has:attachment in:spam');
    expect(formatMailSearch(search, 'fr')).toBe('de:ada avec:pièce dans:indésirables');
  });
});
