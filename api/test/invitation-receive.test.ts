import { generateKeyPairSync } from 'node:crypto';
import { CORE_API_PATHS } from '@ismou-workspace/contracts';
import { MAIL_INVITATION_TYPE_ID, type MailInvitation } from '@ismou-workspace/mail-contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { MailAppOptions } from '../src/mail.app';
import { signEmail } from '../src/modules/outbound/dkim';
import { createFakeImap } from './support/fake-imap';
import {
  ADA,
  createMailTest,
  DOMAIN,
  GRACE,
  json,
  linkedMailbox,
  type MailTest,
  providedEntity,
  providedOperation,
} from './support/mail-test-app';

const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nEND:VCALENDAR';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const PUBLIC = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

const invitation = (extra: string[] = []) =>
  [
    'From: Charles <charles@sender.test>',
    `To: grace@${DOMAIN}`,
    'Subject: Invitation',
    'Date: Mon, 8 Dec 2026 02:10:11 +0100',
    'Message-ID: <one@sender.test>',
    ...extra,
    'MIME-Version: 1.0',
    'Content-Type: text/calendar; charset=utf-8; method=REQUEST',
    '',
    ICS,
    '',
  ].join('\r\n');

const signedBy = async (raw: string, domain = 'sender.test') =>
  signEmail(Buffer.from(raw), { domain, selector: 'mail', privateKey: KEY });

/** The calendar side: what it is asked to apply. */
function calendarSide() {
  const asked: { emailId: string; ownerId: string; kind: string }[] = [];
  const answers: number[] = [];
  const routes = new Hono().post(CORE_API_PATHS.entityAction, (context) => {
    asked.push({
      emailId: context.req.param('entityId'),
      ownerId: context.req.param('ownerId'),
      kind: context.req.query('kind') ?? '',
    });
    return context.body(null, (answers.shift() ?? 204) as 204);
  });
  return { routes, asked, answers };
}

async function setup(overrides: Partial<MailAppOptions> = {}) {
  const calendar = calendarSide();
  const clock = { now: new Date('2026-12-08T10:00:00Z') };
  const test = await createMailTest(
    { now: () => clock.now, ...overrides },
    { routes: calendar.routes },
  );
  for (const domain of ['sender.test', 'other.test']) {
    test.dns.setTxt(`mail._domainkey.${domain}`, `v=DKIM1; k=rsa; p=${PUBLIC}`);
  }
  const after = (seconds: number) => {
    clock.now = new Date(clock.now.getTime() + seconds * 1000);
  };
  return { test, calendar, after };
}

async function received(test: MailTest, raw: Buffer | string) {
  await test.configureServer();
  const grace =
    test.services.mailboxes.owned(GRACE)[0] ?? (await test.hostedMailbox(GRACE, `grace@${DOMAIN}`));
  const refusal = await test.services.inbound.receive({
    raw: Buffer.from(raw),
    ip: '198.51.100.20',
    helo: 'mx.sender.test',
    envelopeFrom: 'charles@sender.test',
    recipients: [grace],
    envelopeTo: [grace.address],
    secure: true,
  });
  expect(refusal).toBeNull();
  const [email] = test.services.emails.list({ mailboxIds: [grace.id], limit: 1 });
  return email?.id ?? '';
}

async function readInvitation(test: MailTest, ownerId: string, id: string) {
  const response = await test.provider('GET', providedEntity(MAIL_INVITATION_TYPE_ID, id), {
    ownerId,
    permission: 'mail.invitation:read',
  });
  expect(response.status).toBe(200);
  return (await json<{ data: MailInvitation }>(response)).data;
}

describe('a received invitation', () => {
  it('is believed when signed by its author’s domain, and hands out its calendar', async () => {
    const { test } = await setup();
    const id = await received(test, await signedBy(invitation()));
    expect(await readInvitation(test, GRACE, id)).toEqual({
      from: 'charles@sender.test',
      addresses: [`grace@${DOMAIN}`],
      authenticated: true,
      autoFile: true,
    });
    const file = await test.provider('GET', providedOperation(MAIL_INVITATION_TYPE_ID, id, 'ics'), {
      ownerId: GRACE,
      permission: 'mail.invitation:read',
    });
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(file.headers.get('content-disposition')).toMatch(/^attachment/);
    expect((await file.text()).trim()).toBe(ICS);
    const other = await test.provider('GET', providedEntity(MAIL_INVITATION_TYPE_ID, id), {
      ownerId: ADA,
      permission: 'mail.invitation:read',
    });
    // The platform says an entity its provider doesn't have is gone.
    expect(other.status).toBe(410);
  });

  it('isn’t believed forged, however its headers put it', async () => {
    const { test } = await setup();
    const tampered = (await signedBy(invitation()))
      .toString()
      .replace('REQUEST\r\nEND', 'CANCEL\r\nEND');
    const forged = [
      tampered,
      // Signed, but by someone else's domain.
      await signedBy(invitation(), 'other.test'),
      // Claims a check nobody did.
      invitation([`Authentication-Results: mail.example.org; dkim=pass; spf=pass; dmarc=pass`]),
      // A second author added above the signed one.
      `From: boss@other.test\r\n${await signedBy(invitation())}`,
    ];
    for (const raw of forged) {
      const id = await received(test, raw);
      expect((await readInvitation(test, GRACE, id)).authenticated).toBe(false);
    }
  });

  it('files nothing by itself from the spam', async () => {
    const { test } = await setup();
    await received(test, await signedBy(invitation()));
    test.services.preferences.change(GRACE, { blockedSenders: { add: '@sender.test' } });
    await received(test, await signedBy(invitation()));
    const [grace] = test.services.mailboxes.owned(GRACE);
    const [spam] = test.services.emails.list({
      mailboxIds: [grace?.id ?? ''],
      folder: 'spam',
      limit: 1,
    });
    expect((await readInvitation(test, GRACE, spam?.id ?? '')).autoFile).toBe(false);
  });

  it('asks Calendar to apply it, again after a failure, not once it is gone', async () => {
    const { test, calendar, after } = await setup();
    const id = await received(test, await signedBy(invitation()));
    calendar.answers.push(503);
    await test.services.invitations.run();
    await test.services.invitations.run();
    expect(calendar.asked).toEqual([{ emailId: id, ownerId: GRACE, kind: 'invitation' }]);
    after(61);
    calendar.answers.push(404);
    await test.services.invitations.run();
    after(3600);
    await test.services.invitations.run();
    expect(calendar.asked).toHaveLength(2);
  });

  it('is told apart from any other email, and from one sent here', async () => {
    const { test, calendar } = await setup();
    await received(test, invitation().replace('text/calendar', 'text/plain'));
    await test.services.invitations.run();
    expect(calendar.asked).toEqual([]);
  });

  it('is found in a linked mailbox, unbelieved without a signature', async () => {
    const imap = createFakeImap();
    const { test, calendar } = await setup({ connectImap: imap.connect });
    const mailbox = linkedMailbox(test, ADA);
    await test.services.imapCheck.checkDue();
    imap.add('INBOX', {
      from: 'charles@sender.test',
      headers: [
        'Authentication-Results: mx.linked.test; dkim=pass; dmarc=pass',
        'Content-Type: text/calendar; method=REQUEST',
      ],
      body: ICS,
    });
    await test.services.imapCheck.checkDue();
    await test.services.invitations.run();
    expect(calendar.asked).toHaveLength(1);
    const [asked] = calendar.asked;
    expect(await readInvitation(test, ADA, asked?.emailId ?? '')).toMatchObject({
      from: 'charles@sender.test',
      addresses: [mailbox.address],
      authenticated: false,
      autoFile: true,
    });
    // Gmail files what it receives in its own calendar.
    const gmail = test.services.mailboxes.link(ADA, {
      address: 'ada@gmail.test',
      name: null,
      imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
      smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
      username: 'ada@gmail.test',
      password: 'secret',
    });
    const [found] = await test.services.backends.imap(gmail).list({ limit: 1, folder: 'inbox' });
    expect((await readInvitation(test, ADA, found?.id ?? '')).autoFile).toBe(false);
  });
});
