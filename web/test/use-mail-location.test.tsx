import { describe, expect, it } from 'vitest';
import { placeOfPath } from '../src/features/places/places';
import {
  emailAddress,
  listAddress,
  mailLocationOf,
} from '../src/features/places/use-mail-location';

const read = (address: string) => {
  const url = new URL(address, 'https://mail.test');
  return mailLocationOf(url.pathname, url.searchParams);
};

const ref = { providerId: 'mail', ownerId: 'ada', emailId: 'a/b 1' };

describe('what an address says', () => {
  it('names each place', () => {
    for (const id of [
      'inbox',
      'starred',
      'sent',
      'archive',
      'drafts',
      'scheduled',
      'spam',
      'trash',
    ] as const) {
      expect(read(listAddress({ id })).place).toEqual({ id });
    }
    expect(placeOfPath('/folders')).toBeUndefined();
    expect(placeOfPath('/nowhere')).toBeUndefined();
  });

  it('keeps a folder’s path, accents and spaces included', () => {
    const place = { id: 'folder', path: 'Famille/Été 2026' } as const;
    expect(listAddress(place)).toBe('/folders/Famille/%C3%89t%C3%A9%202026');
    expect(read(listAddress(place)).place).toEqual(place);
  });

  it('keeps the mailbox, the filters and the search', () => {
    const address = listAddress(
      { id: 'search' },
      { mailboxKey: 'box', only: ['unread', 'reply'], search: 'de:Tom avec:pj' },
    );
    expect(read(address)).toMatchObject({
      place: { id: 'search' },
      mailboxKey: 'box',
      only: ['unread', 'reply'],
      search: 'de:Tom avec:pj',
    });
    expect(read('/?only=unread,nonsense').only).toEqual(['unread']);
  });

  it('remembers the list beside an email', () => {
    const place = { id: 'folder', path: 'Home' } as const;
    const beside = read(emailAddress(ref, place, { mailboxKey: 'box' }));
    expect(beside).toMatchObject({ place, mailboxKey: 'box' });
    expect(beside.email?.providerId).toBe('mail');
    // Opened from another app: over the Inbox.
    expect(read('/emails/mail/ada/e1')).toMatchObject({
      place: { id: 'inbox' },
      email: { emailId: 'e1' },
    });
    expect(read(emailAddress(ref, { id: 'search' }, { search: 'cat' }))).toMatchObject({
      place: { id: 'search' },
      search: 'cat',
    });
  });
});
