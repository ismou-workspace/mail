import type { MailBody } from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  composeHtml,
  draftInputOf,
  emptyCompose,
  entriesOf,
  forwardCompose,
  forwardSubject,
  refusalOf,
  replyCompose,
  replySubject,
  signatureFor,
} from '../src/features/compose/compose';
import { email, mailbox } from './support/mail-app';

const box = mailbox({ aliases: [{ address: 'home@example.com', name: null }] });
const own = box.data.address;
const words = {
  forward: 'Tr : ',
  wrote: (date: string, who: string) => `On ${date}, ${who} wrote:`,
  forwarded: 'Forwarded',
  from: 'From',
  date: 'Date',
  subject: 'Subject',
  to: 'To',
  formatDate: () => 'Monday',
};
const body: MailBody = { text: 'Hi <there>', html: null };
const source = (data: Parameters<typeof email>[1]) => ({
  mailbox: box,
  mailboxKey: 'k',
  email: email(box, data),
  body,
  words,
});

describe('recipients', () => {
  it('splits a pasted list into one entry each, the wrong ones kept', () => {
    expect(entriesOf('Ada <ada@example.org>, bob@example.org; nope')).toEqual([
      'Ada <ada@example.org>',
      'bob@example.org',
      'nope',
    ]);
  });
});

describe('a reply', () => {
  it('answers the sender, and everyone but oneself for all', () => {
    const data = {
      to: [
        { address: 'home@example.com', name: null },
        { address: 'sam@example.org', name: null },
      ],
      cc: [{ address: own, name: null }],
    };
    const one = replyCompose(source(data), false);
    expect([one.from, one.to, one.cc]).toEqual([
      'home@example.com',
      ['Grace <grace@example.org>'],
      [],
    ]);
    expect(replyCompose(source(data), true).cc).toEqual(['sam@example.org']);
  });

  it('quotes the email under its date and writer', () => {
    const state = replyCompose(source({}), false);
    expect(state.quote).toContain('On Monday, Grace wrote:');
    expect(state.quote).toContain('Hi &lt;there&gt;');
  });

  it('prefixes once, in both languages', () => {
    expect(replySubject('Hens')).toBe('Re: Hens');
    expect(replySubject('RE : Hens')).toBe('RE : Hens');
    expect(forwardSubject('Tr : ', 'Hens')).toBe('Tr : Hens');
    expect(forwardSubject('Fwd: ', 'Tr: Hens')).toBe('Tr: Hens');
    expect(forwardCompose(source({ subject: 'Fw : Hens' })).subject).toBe('Fw : Hens');
  });

  it('is signed only when replies are', () => {
    const state = replyCompose(source({}), false);
    expect(signatureFor(state, '<p>Ada</p>', false)).toBeNull();
    expect(signatureFor(state, '<p>Ada</p>', true)).toBe('<p>Ada</p>');
    expect(signatureFor(emptyCompose('k', own), '<p>Ada</p>', false)).toBe('<p>Ada</p>');
    expect(composeHtml(state, '<p>Ada</p>')).toMatch(/-- .*<p>Ada<\/p>.*blockquote/);
  });
});

describe('what is refused', () => {
  const state = { ...emptyCompose('k', own), to: ['ada@example.org'], text: 'Hi' };

  it('asks for a recipient, a right address and words; an empty subject passes', () => {
    expect(refusalOf({ ...state, to: [] })).toEqual({ why: 'nobody' });
    expect(refusalOf({ ...state, cc: ['nope'] })).toEqual({ why: 'wrong', entry: 'nope' });
    expect(refusalOf({ ...state, text: ' ' })).toEqual({ why: 'empty' });
    expect(refusalOf(state)).toBeNull();
    expect(draftInputOf(state, null).to).toEqual([{ address: 'ada@example.org', name: null }]);
  });

  it('counts the files against 25 MB', () => {
    const big = new File([], 'film.mov');
    Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
    expect(refusalOf({ ...state, files: [big] })?.why).toBe('large');
  });
});
