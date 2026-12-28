import { describe, expect, it } from 'vitest';
import { createCalendarSide, sendInvitation } from './support/calendar-side';
import { ADA, createMailTest, GRACE, json, linkedMailbox } from './support/mail-test-app';

const request = (to: string[], from: string | null = null) =>
  ({ method: 'REQUEST', to, from, title: 'Planning' }) as const;

async function setup() {
  const calendar = createCalendarSide();
  const test = await createMailTest({}, { routes: calendar.routes });
  return { calendar, test };
}

describe('sending an invitation', () => {
  it('emails it from the owner’s mailbox, with its calendar part, once', async () => {
    const { calendar, test } = await setup();
    const ada = await test.hostedMailbox(ADA, 'ada@example.org');
    test.dns.setMx('elsewhere.net', 'mx.elsewhere.net');
    test.dns.setA('mx.elsewhere.net', '198.51.100.5');
    calendar.invitations.set('one', request(['guest@elsewhere.net', 'ADA@example.org']));
    const [first, second] = await Promise.all([
      sendInvitation(test, ADA, 'one'),
      sendInvitation(test, ADA, 'one'),
    ]);
    expect(await json(first)).toEqual({ state: 'sent', message: null });
    expect(await json(second)).toEqual({ state: 'sent', message: null });
    expect(await json(sendInvitation(test, ADA, 'one'))).toEqual({ state: 'sent', message: null });
    await test.services.outbound.kick();
    await test.services.outbound.idle();
    expect(calendar.asked).toEqual(['ada@example.org']);
    expect(test.sent).toHaveLength(1);
    expect(test.sent[0]?.envelope.to).toEqual(['guest@elsewhere.net']);
    const raw = test.sent[0]?.raw.toString() ?? '';
    expect(raw).toMatch(/Content-Type: text\/calendar; charset=utf-8; method=REQUEST/i);
    expect(raw).toContain('Planning &lt;today&gt;');
    const kept = test.services.emails.list({ mailboxIds: [ada.id], limit: 10 });
    expect(kept.map(({ subject, draft }) => [subject, draft])).toEqual([
      ['Invitation: Planning', false],
    ]);
  });

  it('delivers to a guest on the same server, from the address asked for', async () => {
    const { calendar, test } = await setup();
    await test.hostedMailbox(ADA, 'ada@example.org');
    const grace = await test.hostedMailbox(GRACE, 'grace@example.org');
    const work = await test.hostedMailbox(ADA, 'work@example.org');
    calendar.invitations.set('two', request(['grace@example.org'], 'work@example.org'));
    expect(await json(sendInvitation(test, ADA, 'two'))).toMatchObject({ state: 'sent' });
    const [received] = test.services.emails.list({ mailboxIds: [grace.id], limit: 10 });
    expect(received?.from?.address).toBe(work.address);
    expect(received?.subject).toBe('Invitation: Planning');
    // Sent from here by the mailbox it names: believed without a lookup.
    expect(received?.senderVerified).toBe(true);
  });

  it('uses no one else’s mailbox, and says when there is none', async () => {
    const { calendar, test } = await setup();
    await test.hostedMailbox(GRACE, 'grace@example.org');
    calendar.invitations.set('three', request(['guest@elsewhere.net'], 'grace@example.org'));
    expect(await json(sendInvitation(test, ADA, 'three'))).toMatchObject({ state: 'no-mailbox' });
    expect(test.sent).toEqual([]);
    linkedMailbox(test, ADA);
    expect(await json(sendInvitation(test, ADA, 'three'))).toMatchObject({ state: 'sent' });
    expect(test.sent[0]?.envelope.from).toBe('ada@linked.test');
    expect(calendar.asked).toEqual(['ada@linked.test']);
  });

  it('answers only the app the invitation is from', async () => {
    const { calendar, test } = await setup();
    await test.hostedMailbox(ADA, 'ada@example.org');
    calendar.invitations.set('four', request(['guest@elsewhere.net']));
    for (const by of [{ callerAppId: 'drive' }, { via: { type: 'calendar.event', id: 'x' } }]) {
      expect((await sendInvitation(test, ADA, 'four', by)).status).toBe(403);
    }
    expect((await sendInvitation(test, ADA, 'missing')).status).toBe(404);
    expect(test.sent).toEqual([]);
  });

  it('keeps nothing when the server refuses, so it can be asked again', async () => {
    const { calendar, test } = await setup();
    const mailbox = linkedMailbox(test, ADA);
    calendar.invitations.set('five', request(['guest@elsewhere.net']));
    test.answers.set('smtp.linked.test', (mail) => ({
      accepted: [],
      rejected: mail.envelope.to.map((address) => ({
        address,
        response: '451 Later.',
        permanent: false,
      })),
    }));
    expect((await sendInvitation(test, ADA, 'five')).status).toBe(502);
    expect(test.services.emails.list({ mailboxIds: [mailbox.id], limit: 10 })).toEqual([]);
    test.answers.delete('smtp.linked.test');
    expect(await json(sendInvitation(test, ADA, 'five'))).toMatchObject({ state: 'sent' });
  });
});
