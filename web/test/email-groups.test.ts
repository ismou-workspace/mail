import { describe, expect, it } from 'vitest';
import { dateGroupOf, daysBetween } from '../src/features/emails/email-groups';
import { listParams, mergePages, nextPageBefore } from '../src/features/emails/use-emails';
import { email, mailbox } from './support/mail-app';

const local = (day: number, hour: number) => new Date(2026, 2, day, hour, 30);

describe('days of a list', () => {
  it('are calendar days, across midnight and a change of hour', () => {
    const now = local(30, 0);
    expect(dateGroupOf(local(30, 0).toISOString(), now)).toBe('today');
    expect(dateGroupOf(local(29, 23).toISOString(), now)).toBe('yesterday');
    expect(dateGroupOf(local(24, 12).toISOString(), now)).toBe('week');
    expect(dateGroupOf(local(23, 12).toISOString(), now)).toBe('earlier');
    // Europe puts its clocks forward on 29 March 2026.
    expect(daysBetween(local(28, 12), local(30, 0))).toBe(2);
  });
});

describe('pages of several providers', () => {
  const box = mailbox();
  const at = (minute: number, providerId = 'mail') =>
    email(box, { date: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString() }, { providerId });

  it('start the next page where no provider skips an email, and merge them once', () => {
    const full = Array.from({ length: 50 }, (_, minute) => at(100 + minute));
    const few = [at(1, 'google')];
    expect(nextPageBefore({ entities: [...full, ...few] })).toBe(full[0]?.data.date);
    expect(nextPageBefore({ entities: few })).toBeUndefined();
    const merged = mergePages([{ entities: [full[0] as never] }, { entities: [full[0] as never] }]);
    expect(merged).toHaveLength(1);
  });

  it('ask a chosen mailbox alone, hidden ones only in All inboxes', () => {
    const scope = { place: { id: 'inbox' }, only: [], search: '' } as const;
    expect(listParams({ ...scope, mailbox: box }, undefined)).toEqual({
      limit: '50',
      mailbox: box.id,
      folder: 'inbox',
    });
    expect(listParams({ ...scope, mailbox: undefined }, '2026-01-01T00:00:00Z')).toMatchObject({
      visible: 'true',
      before: '2026-01-01T00:00:00Z',
    });
  });
});
