import {
  EMAIL_TYPE_ID,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailboxCheckResult,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import { createFakeImap } from './support/fake-imap';
import {
  ADA,
  createMailTest,
  json,
  linkedMailbox,
  PROVIDED_EMAILS,
  providedOperation,
} from './support/mail-test-app';

const START = new Date('2026-12-01T10:00:00Z');
const HOUR = 3600;

async function setup() {
  const clock = { now: START };
  const imap = createFakeImap();
  const test = await createMailTest({ now: () => clock.now, connectImap: imap.connect });
  const mailbox = linkedMailbox(test, ADA);
  const after = (seconds: number) => {
    clock.now = new Date(START.getTime() + seconds * 1000);
  };
  const check = () => test.services.imapCheck.checkDue();
  const notified = async () => {
    await test.core.changes();
    return test.core.state.notifications;
  };
  const row = () => test.services.mailboxes.require(mailbox.id);
  return { test, imap, mailbox, after, check, notified, row };
}

describe('checking linked mailboxes', () => {
  it('only records where it stands the first time, then tells what arrived', async () => {
    const { imap, check, notified } = await setup();
    imap.add('INBOX', { subject: 'Old' });
    await check();
    expect(await notified()).toEqual([]);
    imap.add('INBOX', { subject: 'Coming?', from: 'charles@elsewhere.net' });
    await check();
    expect(await notified()).toMatchObject([
      {
        accountId: ADA,
        level: 'important',
        messages: { en: { title: 'charles@elsewhere.net', body: 'Coming?' } },
      },
    ]);
  });

  it('files a blocked sender’s in the spam, and sums up many', async () => {
    const { test, imap, check, notified, mailbox } = await setup();
    await check();
    test.services.preferences.change(ADA, { blockedSenders: { add: '@junk.test' } });
    imap.add('INBOX', { subject: 'Win', from: 'spam@junk.test' });
    for (const subject of ['A', 'B', 'C', 'D']) imap.add('INBOX', { subject });
    await check();
    expect(imap.subjects('Junk')).toEqual(['Win']);
    expect(await notified()).toMatchObject([
      { messages: { fr: { title: '4 nouveaux mails', body: mailbox.address } } },
    ]);
  });

  it('tries a refused password once an hour, and says once that it stopped answering', async () => {
    const { imap, check, notified, after, row } = await setup();
    imap.state.refuses = true;
    await check();
    expect(row()).toMatchObject({ signInRefused: true, triedAt: START, checkedAt: null });
    expect(row().linkError).toContain('refused');
    const tried = imap.state.connections;
    after(300);
    await check();
    expect(imap.state.connections).toBe(tried);
    after(25 * HOUR);
    await check();
    after(27 * HOUR);
    await check();
    expect(await notified()).toMatchObject([
      { level: 'important', messages: { en: { body: 'Its emails may be missing.' } } },
    ]);
    expect(await notified()).toHaveLength(1);
    imap.state.refuses = false;
    after(29 * HOUR);
    await check();
    expect(row()).toMatchObject({ linkError: null, failingSince: null, signInRefused: false });
  });

  it('is asked for at most every 10 seconds', async () => {
    const { test, imap, after, mailbox } = await setup();
    const ask = () =>
      json<MailboxCheckResult>(
        test.provider(
          'POST',
          providedOperation(MAILBOX_TYPE_ID, mailbox.id, MAILBOX_OPERATIONS.check),
          { ownerId: ADA, permission: `${MAILBOX_TYPE_ID}:read`, body: {} },
        ),
      );
    expect(await ask()).toMatchObject({ state: 'ok', newEmails: 0 });
    imap.add('INBOX');
    after(5);
    expect((await ask()).newEmails).toBe(0);
    after(11);
    expect((await ask()).newEmails).toBe(1);
  });

  it('lists over several folders what has none asked', async () => {
    const { test, imap } = await setup();
    imap.createFolder('All Mail', '\\All');
    imap.createFolder('Work');
    for (const folder of ['INBOX', 'Sent', 'Work', 'Trash', 'Junk', 'All Mail'])
      imap.add(folder, { subject: folder, flags: ['\\Flagged'] });
    imap.add('Sent', { subject: 'To Charles', to: ['charles@elsewhere.net'] });
    const subjects = async (query: string) =>
      (
        await json<{ entities: { data: { subject: string } }[] }>(
          test.provider('GET', `${PROVIDED_EMAILS}?${query}`, {
            ownerId: ADA,
            permission: `${EMAIL_TYPE_ID}:read`,
          }),
        )
      ).entities
        .map(({ data }) => data.subject)
        .sort();
    expect(await subjects('flagged=true')).toEqual(['INBOX', 'Sent', 'Work']);
    expect(await subjects('flagged=true&limit=10')).toEqual(['INBOX', 'Sent']);
    expect(await subjects('with=charles@elsewhere.net')).toEqual(['To Charles']);
    // Answered by hand: a linked mailbox's own emails to answer.
    expect(await subjects('needsReply=true')).toEqual(['INBOX', 'Work']);
  });
});
