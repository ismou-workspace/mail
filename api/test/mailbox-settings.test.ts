import { describe, expect, it } from 'vitest';
import { en } from '../src/translations/en';
import { createFakeImap } from './support/fake-imap';
import { ADA, createMailTest, GRACE, linkedMailbox } from './support/mail-test-app';
import { actionsOf, fieldOf, listOf, noticesOf, settingsOf } from './support/settings';

const CONNECT = { address: 'ada@linked.test', password: 'hunter2 secret' };
const SERVERS = {
  'imap-host': 'imap.linked.test',
  'imap-port': 993,
  'imap-security': 'tls',
  'smtp-host': 'smtp.linked.test',
  'smtp-port': 465,
  'smtp-security': 'tls',
  username: 'ada@linked.test',
};

async function linking() {
  const imap = createFakeImap();
  /** What the outgoing server answers: `null` when it takes the sign-in. */
  const smtp: { failure: string | null } = { failure: null };
  const test = await createMailTest({
    connectImap: imap.connect,
    smtpCheck: async () => smtp.failure,
    webFetch: (async () => new Response('', { status: 404 })) as typeof fetch,
  });
  return { test, imap, smtp, settings: settingsOf(test) };
}

describe('a mailbox’s settings', () => {
  it('links a mailbox whose servers are found', async () => {
    const { test, settings } = await linking();

    const { result } = await settings.act('connect-mailbox', { input: CONNECT });

    const [row] = test.services.mailboxes.owned(ADA);
    expect(result?.goTo).toEqual({ page: 'mailbox', of: row?.id });
    expect(row?.imap?.host).toBe('imap.linked.test');
    expect((await settings.act('connect-mailbox', { input: CONNECT })).status).toBe(422);
  });

  it('asks for the servers when they refuse, tries them, then links', async () => {
    const { test, smtp, settings } = await linking();
    smtp.failure = '535 No';

    const refused = await settings.act('connect-mailbox', { input: CONNECT });
    expect(refused.result?.form?.title).toBe(en.connect.serversFound);
    expect(JSON.stringify(refused.body)).not.toContain(CONNECT.password);

    const tried = await settings.act('try-servers', { input: { ...CONNECT, ...SERVERS } });
    expect(JSON.stringify(tried.body)).toContain('535 No');
    expect(JSON.stringify(tried.body)).toContain(en.connect.found(0));
    expect(JSON.stringify(tried.body)).not.toContain(CONNECT.password);
    expect(test.services.mailboxes.owned(ADA)).toEqual([]);

    smtp.failure = null;
    const linked = await settings.act('connect-mailbox', { input: { ...CONNECT, ...SERVERS } });
    expect(linked.result?.goTo?.page).toBe('mailbox');
  });

  it('refuses a second step with a field its form lacks, or without a server', async () => {
    const { settings } = await linking();

    const extra = await settings.act('connect-mailbox', {
      input: { ...CONNECT, ...SERVERS, admin: 'yes' },
    });
    expect(extra.status).toBe(422);
    const noHost = await settings.act('connect-mailbox', {
      input: { ...CONNECT, ...SERVERS, 'imap-host': '' },
    });
    expect(noHost.status).toBe(422);
  });

  it('offers the servers by hand', async () => {
    const { settings } = await linking();

    const { result } = await settings.act('manual', { input: { address: CONNECT.address } });

    expect(JSON.stringify(result?.form)).toContain('imap-host');
  });

  it('says what Gmail and Microsoft ask', async () => {
    const { smtp, settings } = await linking();
    smtp.failure = '535 No';

    const gmail = await settings.act('connect-mailbox', {
      input: { address: 'ada@gmail.com', password: 'p' },
    });
    const microsoft = await settings.act('connect-mailbox', {
      input: { address: 'ada@outlook.com', password: 'p' },
    });

    expect(JSON.stringify(gmail.body)).toContain('https://myaccount.google.com/apppasswords');
    expect(JSON.stringify(microsoft.body)).toContain(en.connect.ownSignIn('Microsoft'));
  });

  it('shows a linked mailbox that fails, and fixes it with a new password', async () => {
    const { test, smtp, settings } = await linking();
    const row = linkedMailbox(test, ADA);
    test.services.mailboxes.setLinkState(row.id, 'Refused', true, new Date());

    const page = await settings.page('mailbox', { of: row.id });
    expect(noticesOf(page)).toEqual([en.mailbox.rejected]);
    expect(actionsOf(page)).toEqual(
      expect.arrayContaining(['update-password', 'check', 'change-servers']),
    );
    expect((await settings.overview()).attention?.label).toBe(en.account.notResponding);
    expect(JSON.stringify(page)).not.toContain('"value":"secret"');

    smtp.failure = '535 No';
    const refused = await settings.act(
      'update-password',
      { input: { password: 'wrong' } },
      { of: row.id },
    );
    expect(refused.status).toBe(422);

    smtp.failure = null;
    const fixed = await settings.act(
      'update-password',
      { input: { password: 'right' } },
      { of: row.id },
    );
    expect(fixed.result?.message).toBe(en.mailbox.working);
    expect(test.services.mailboxes.require(row.id).linkError).toBeNull();
  });

  it('checks for new mail, changes the servers and lets the mailbox go', async () => {
    const { test, settings } = await linking();
    const row = linkedMailbox(test, ADA);

    const checked = await settings.act('check', {}, { of: row.id });
    expect(checked.result?.message).toBe(en.mailbox.noNewEmail);

    const changed = await settings.act(
      'change-servers',
      { input: { ...SERVERS, 'imap-host': 'other.linked.test' } },
      { of: row.id },
    );
    expect(changed.result?.message).toBe(en.saved);
    expect(test.services.mailboxes.require(row.id).imap?.host).toBe('other.linked.test');

    const gone = await settings.act('disconnect-mailbox', {}, { of: row.id });
    expect(gone.result?.goTo).toEqual({ page: 'main' });
    expect(test.services.mailboxes.find(row.id)).toBeUndefined();
  });

  it('keeps the name, the signature and whether it shows with the others', async () => {
    const { test, settings } = await linking();
    await test.verifiedDomain('open.test', 'everyone');
    const row = await test.hostedMailbox(ADA, 'ada@open.test');
    linkedMailbox(test, ADA);

    await settings.set('mailbox', { name: 'Ada' }, { of: row.id });
    await settings.set('mailbox', { signature: 'Ada\n\nLondon' }, { of: row.id });
    await settings.set('mailbox', { visible: false }, { of: row.id });

    expect(test.services.mailboxes.require(row.id)).toMatchObject({
      name: 'Ada',
      signature: '<p>Ada</p><p>London</p>',
    });
    expect(test.services.mailboxes.isVisible(row.id, ADA)).toBe(false);
    const page = await settings.page('mailbox', { of: row.id });
    expect(fieldOf(page, 'signature')).toMatchObject({ value: 'Ada\n\nLondon' });
  });

  it('makes an address and deletes it with the password asked', async () => {
    const { test, settings } = await linking();
    await test.verifiedDomain('open.test', 'everyone');

    const reserved = await settings.act('create-address', {
      input: { local: 'postmaster', domain: 'open.test', name: '' },
    });
    expect(reserved.status).toBe(422);
    const made = await settings.act('create-address', {
      input: { local: 'Ada', domain: 'open.test', name: 'Ada' },
    });
    expect(made.result?.message).toBe(en.address.ready('ada@open.test'));
    const of = made.result?.goTo?.of as string;

    const page = await settings.page('mailbox', { of });
    expect(JSON.stringify(page)).toContain('"password":true');
    const unchecked = await settings.act('delete-mailbox', {}, { of }, { passwordChecked: false });
    expect(unchecked.status).toBe(403);
    expect(test.services.mailboxes.owned(ADA)).toHaveLength(1);
    await settings.act('delete-mailbox', {}, { of });
    expect(test.services.mailboxes.owned(ADA)).toEqual([]);
  });

  it('leaves to administrators an address they made, and to others what is theirs', async () => {
    const { test, settings } = await linking();
    const row = await test.hostedMailbox(ADA, 'ada@example.org');

    const page = await settings.page('mailbox', { of: row.id });
    expect(actionsOf(page)).not.toContain('delete-mailbox');
    expect((await settings.act('delete-mailbox', {}, { of: row.id })).status).toBe(403);

    const others = settingsOf(test, GRACE);
    expect(await others.pageStatus('mailbox', { of: row.id })).toBe(404);
    expect((await others.set('mailbox', { name: 'x' }, { of: row.id })).status).toBe(404);
    expect((await others.act('delete-mailbox', {}, { of: row.id })).status).toBe(404);
    expect((await others.act('check', {}, { of: row.id })).status).toBe(404);
    expect(listOf(await others.page('main'), 'mailboxes').items).toEqual([]);
  });
});
