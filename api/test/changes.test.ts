import type { ChangeReport, ProviderEntity } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
} from '@ismou-workspace/mail-contracts';
import { MAIL_API_PATHS, MAIL_LIVE_TOPICS } from '@ismou-workspace/mail-contracts/api';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  GRACE,
  json,
  type MailTest,
  PROVIDED_EMAILS,
  providedEntity,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

type Change = ChangeReport['changes'][number];

/** An email change, as the core hears it: within its mailbox. */
const emailChange = (
  ownerId: string,
  mailboxId: string,
  change: string,
  id: string | null = null,
): Change => ({
  kind: 'entity',
  type: EMAIL_TYPE_ID,
  ownerId,
  id,
  change: change as 'created',
  ancestors: [{ type: MAILBOX_TYPE_ID, id: mailboxId }],
});

const mailboxChange = (ownerId: string, mailboxId: string, change = 'updated'): Change => ({
  kind: 'entity',
  type: MAILBOX_TYPE_ID,
  ownerId,
  id: mailboxId,
  change: change as 'updated',
  ancestors: [],
});

/** A topic changed for an account, or for every account (`null`). */
const topicChange = (accountId: string | null, topic: string): Change => ({
  kind: 'topic',
  accountId,
  topic,
});

/** What was reported from now on. */
async function reportedAfter(test: MailTest, run: () => unknown): Promise<Change[]> {
  const before = (await test.core.changes()).length;
  await run();
  return (await test.core.changes()).slice(before);
}

const mail = (to: string, subject: string) =>
  Buffer.from(
    [
      'From: Someone <someone@elsewhere.net>',
      `To: ${to}`,
      `Subject: ${subject}`,
      'Message-ID: <a1@elsewhere.net>',
      'Date: Mon, 7 Dec 2026 10:00:00 +0000',
      '',
      'Hello',
      '',
    ].join('\r\n'),
  );

async function sendDraft(test: MailTest, ownerId: string, id: string, body: unknown = {}) {
  return test.provider('POST', providedOperation(EMAIL_TYPE_ID, id, EMAIL_OPERATIONS.send), {
    ownerId,
    permission: `${EMAIL_TYPE_ID}:send`,
    body,
  });
}

async function twoMailboxes(now?: () => Date) {
  const test = await createMailTest(now ? { now } : {});
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
  return { test, ada, grace };
}

describe('live updates: what the mail app reports', () => {
  it('a mail delivered: the email within its mailbox, and the mailbox (its counts)', async () => {
    const { test, grace } = await twoMailboxes();
    let ids: string[] = [];
    const changes = await reportedAfter(test, async () => {
      ids = await test.services.delivery.deliver({
        raw: mail(`grace@${DOMAIN}`, 'News'),
        mailboxes: [grace],
      });
    });
    expect(changes).toEqual([
      emailChange(GRACE, grace.id, 'created', ids[0]),
      mailboxChange(GRACE, grace.id),
    ]);
  });

  it('an email sent: the sender’s emails and mailbox, and the recipient’s new mail', async () => {
    const { test, ada, grace } = await twoMailboxes();
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: `grace@${DOMAIN}`, name: null }],
      subject: 'Engines',
      html: '<p>Hello</p>',
    });
    const changes = await reportedAfter(test, () => sendDraft(test, ADA, draft.id));
    expect(changes).toEqual(
      expect.arrayContaining([
        emailChange(ADA, ada.id, 'updated'),
        mailboxChange(ADA, ada.id),
        expect.objectContaining({ type: EMAIL_TYPE_ID, ownerId: GRACE, change: 'created' }),
        mailboxChange(GRACE, grace.id),
      ]),
    );
  });

  it('a scheduled email: scheduled, then sent by the job', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const { test, ada, grace } = await twoMailboxes(() => now);
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: `grace@${DOMAIN}`, name: null }],
      subject: 'Later',
      html: '',
    });
    expect(
      await reportedAfter(test, () =>
        sendDraft(test, ADA, draft.id, { at: '2026-12-01T12:00:00Z' }),
      ),
    ).toEqual(expect.arrayContaining([emailChange(ADA, ada.id, 'updated', draft.id)]));
    now = new Date('2026-12-01T12:00:01Z');
    const changes = await reportedAfter(test, () => test.services.sending.sendScheduled());
    expect(changes).toEqual(
      expect.arrayContaining([
        emailChange(ADA, ada.id, 'updated'),
        mailboxChange(ADA, ada.id),
        mailboxChange(GRACE, grace.id),
      ]),
    );
  });

  it('an email changed through the core: its mailbox’s counts too', async () => {
    const { test, grace } = await twoMailboxes();
    const [id] = await test.services.delivery.deliver({
      raw: mail(`grace@${DOMAIN}`, 'Read me'),
      mailboxes: [grace],
    });
    const changes = await reportedAfter(test, () =>
      test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, id ?? ''), {
        ownerId: GRACE,
        body: { seen: true },
      }),
    );
    expect(changes).toEqual(
      expect.arrayContaining([
        emailChange(GRACE, grace.id, 'updated', id),
        mailboxChange(GRACE, grace.id),
      ]),
    );
  });

  it('many emails at once (bulk, a folder emptied): some emails within the mailbox', async () => {
    const { test, grace } = await twoMailboxes();
    const ids = await test.services.delivery.deliver({
      raw: mail(`grace@${DOMAIN}`, 'Bulk'),
      mailboxes: [grace],
    });
    const operation = (name: string, body: unknown) =>
      test.provider('POST', providedOperation(MAILBOX_TYPE_ID, grace.id, name), {
        ownerId: GRACE,
        body,
      });
    expect(
      await reportedAfter(test, () => operation(MAILBOX_OPERATIONS.bulk, { ids, action: 'read' })),
    ).toEqual([emailChange(GRACE, grace.id, 'updated'), mailboxChange(GRACE, grace.id)]);
    await operation(MAILBOX_OPERATIONS.bulk, { ids, action: 'trash' });
    expect(
      await reportedAfter(test, () =>
        operation(MAILBOX_OPERATIONS.emptyFolder, { folder: 'trash' }),
      ),
    ).toEqual([emailChange(GRACE, grace.id, 'deleted'), mailboxChange(GRACE, grace.id)]);
  });

  it('the cleanup: emails kept long enough in the trash, gone', async () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const { test, grace } = await twoMailboxes(() => now);
    const [id] = await test.services.delivery.deliver({
      raw: mail(`grace@${DOMAIN}`, 'Old'),
      mailboxes: [grace],
    });
    await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.bulk),
      { ownerId: GRACE, body: { ids: [id], action: 'trash' } },
    );
    expect(await reportedAfter(test, () => test.cleanUp())).toEqual([]);
    // In the trash for longer than it keeps them.
    test.services.emails.update(id ?? '', { trashedAt: new Date('2026-10-01T00:00:00Z') });
    expect(await reportedAfter(test, () => test.cleanUp())).toEqual([
      emailChange(GRACE, grace.id, 'deleted'),
      mailboxChange(GRACE, grace.id),
    ]);
    const { entities } = await json<{ entities: ProviderEntity[] }>(
      test.provider('GET', `${PROVIDED_EMAILS}?folder=trash`, { ownerId: GRACE }),
    );
    expect(entities).toEqual([]);
  });

  it('hosted mailboxes made, changed and deleted: each, and the administration to all', async () => {
    const test = await createMailTest();
    await test.verifiedDomain();
    const admin = test.signIn(ADA, { administrator: true });
    let created: { id: string } = { id: '' };
    const made = await reportedAfter(test, async () => {
      created = await json<{ id: string }>(
        test.send(admin, 'POST', MAIL_API_PATHS.hostedMailboxes, {
          ownerId: GRACE,
          address: `grace@${DOMAIN}`,
          name: null,
          quotaBytes: null,
        }),
      );
    });
    expect(made).toEqual(
      expect.arrayContaining([
        mailboxChange(GRACE, created.id, 'created'),
        topicChange(null, MAIL_LIVE_TOPICS.administration),
        // The domain's count of mailboxes.
        topicChange(null, MAIL_LIVE_TOPICS.domains),
      ]),
    );
    const path = MAIL_API_PATHS.hostedMailbox.replace(':mailboxId', created.id);
    expect(
      await reportedAfter(test, () => test.send(admin, 'PATCH', path, { quotaBytes: 1000 })),
    ).toEqual(
      expect.arrayContaining([
        mailboxChange(GRACE, created.id),
        topicChange(null, MAIL_LIVE_TOPICS.administration),
      ]),
    );
    expect(await reportedAfter(test, () => test.send(admin, 'DELETE', path))).toEqual(
      expect.arrayContaining([
        mailboxChange(GRACE, created.id, 'deleted'),
        topicChange(null, MAIL_LIVE_TOPICS.administration),
      ]),
    );
  });

  it('the account’s preferences: their topic, to that account', async () => {
    const test = await createMailTest();
    const grace = test.signIn(GRACE);
    const changes = await reportedAfter(test, () =>
      test.send(grace, 'PUT', MAIL_API_PATHS.preferences, { remoteImages: 'always' }),
    );
    expect(changes).toEqual([topicChange(GRACE, MAIL_LIVE_TOPICS.preferences)]);
  });

  it('a domain: its topic to every account, and its mailboxes as it stops checking', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const test = await createMailTest({ now: () => now });
    await test.configureServer();
    const grace = test.signIn(GRACE);
    let domainId = '';
    const added = await reportedAfter(test, async () => {
      const created = await json<{ id: string }>(
        test.send(grace, 'POST', MAIL_API_PATHS.domains, { name: 'grace.dev' }),
      );
      domainId = created.id;
    });
    expect(added).toEqual([topicChange(null, MAIL_LIVE_TOPICS.domains)]);
    test.publish(test.services.domains.get(domainId));
    await test.services.domains.check(domainId, null);
    const mailbox = test.services.mailboxes.createHosted(
      { ownerId: GRACE, address: 'grace@grace.dev', name: null, quotaBytes: null },
      GRACE,
    );
    // Its records gone: the domain degrades, its mailbox's status with it.
    test.dns.delete('_dmarc.grace.dev');
    now = new Date('2026-12-02T10:00:00Z');
    const checked = await reportedAfter(test, () => test.services.domains.check(domainId, null));
    expect(checked).toEqual(
      expect.arrayContaining([
        topicChange(null, MAIL_LIVE_TOPICS.domains),
        mailboxChange(GRACE, mailbox.id),
      ]),
    );
    // Checked again, nothing new: a page watching it checks every few seconds.
    expect(await reportedAfter(test, () => test.services.domains.check(domainId, null))).toEqual(
      [],
    );
  });

  it('the server’s settings: the administration and the capabilities, to every account', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const admin = test.signIn(ADA, { administrator: true });
    const changes = await reportedAfter(test, () =>
      test.send(admin, 'PUT', MAIL_API_PATHS.server, { accountDomains: false }),
    );
    expect(changes).toEqual([
      topicChange(null, MAIL_LIVE_TOPICS.administration),
      topicChange(null, MAIL_LIVE_TOPICS.domains),
    ]);
  });

  it('the delivery queue: the administration, to every account, as it changes', async () => {
    const { test, ada } = await twoMailboxes();
    test.dns.setMx('gmail.test', 'mx.gmail.test');
    test.dns.setA('mx.gmail.test', '198.51.100.5');
    test.answers.set('198.51.100.5', ({ envelope }) => ({
      accepted: [],
      rejected: envelope.to.map((address) => ({
        address,
        response: '451 4.7.1 Try later',
        permanent: false,
      })),
    }));
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: 'busy@gmail.test', name: null }],
      subject: 'Hello',
      html: '<p>Hi</p>',
    });
    // Queued, then tried: deferred.
    const queued = await reportedAfter(test, async () => {
      await sendDraft(test, ADA, draft.id);
      await test.services.outbound.idle();
    });
    expect(queued).toEqual(
      expect.arrayContaining([topicChange(null, MAIL_LIVE_TOPICS.administration)]),
    );
    const [item] = test.services.outbound.list().items;
    await test.core.clearChanges();
    // Tried again by hand.
    await test.services.outbound.retry(item?.id ?? '');
    expect(await test.core.changes()).toEqual([topicChange(null, MAIL_LIVE_TOPICS.administration)]);
    await test.core.clearChanges();
    // Given up on: the sender's bounce, and the queue.
    await test.services.outbound.cancel(item?.id ?? '');
    expect(await test.core.changes()).toEqual(
      expect.arrayContaining([
        topicChange(null, MAIL_LIVE_TOPICS.administration),
        emailChange(ADA, ada.id, 'created', expect.any(String)),
      ]),
    );
  });
});
