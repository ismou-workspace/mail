import { describe, expect, it } from 'vitest';
import { needsReplyOf, type ReplyClues } from '../src/modules/emails/needs-reply';

const ada = { address: 'ada@example.org', name: null };
const clues: ReplyClues = {
  from: { address: 'charles@elsewhere.net', name: 'Charles' },
  to: [{ address: 'Ada@Example.org', name: null }],
  addresses: [ada.address],
  text: 'Are you coming?',
};

describe('an email that needs a reply', () => {
  it('is a question written to the person by someone who reads answers', () => {
    expect(needsReplyOf(clues)).toBe(true);
    // A list reads no body.
    expect(needsReplyOf({ ...clues, text: undefined })).toBe(true);
    expect(needsReplyOf({ ...clues, autoSubmitted: 'no' })).toBe(true);
  });

  it.each<[string, Partial<ReplyClues>]>([
    ['not written to them', { to: [{ address: 'other@example.org', name: null }] }],
    ['written to many', { to: [ada, ada, ada, ada, ada, ada] }],
    ['from a list', { listId: '<news.example.org>' }],
    ['offering to unsubscribe', { listUnsubscribe: '<mailto:off@example.org>' }],
    ['written by a machine', { autoSubmitted: 'auto-generated' }],
    ['sent in bulk', { precedence: 'Bulk' }],
    ['from an address nobody reads', { from: { address: 'no-reply@shop.test', name: null } }],
    ['from the mailbox itself', { from: ada }],
    ['asking nothing', { text: 'See you there.' }],
    ['asking only in what it quotes', { text: 'Yes.\n\nOn Monday, Ada wrote:\n> Coming?' }],
    ['with a question mark only in a link', { text: 'https://example.org/?a=1' }],
  ])('is not one %s', (_, change) => {
    expect(needsReplyOf({ ...clues, ...change })).toBe(false);
  });
});
