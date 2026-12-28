import { describe, expect, it } from 'vitest';
import { en } from '../src/translations/en';
import { ADA, createMailTest, GRACE, writeDraft } from './support/mail-test-app';
import { actionsOf, fieldOf, listOf, noticesOf, settingsOf } from './support/settings';

const admin = (test: Awaited<ReturnType<typeof createMailTest>>) =>
  settingsOf(test, ADA, 'administration');

describe('the administration’s settings', () => {
  it('checks the server, once a day unless asked', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const settings = admin(test);

    const page = await settings.page('main');
    const first = test.services.settings.storedChecks()?.checkedAt;
    await settings.page('main');

    expect(fieldOf(page, 'check-hostname')).toMatchObject({ value: 'OK' });
    expect(test.services.settings.storedChecks()?.checkedAt).toBe(first);
    const run = await settings.act('run-checks');
    expect(run.status).toBe(200);
    expect((await settings.overview()).entries.length).toBeGreaterThan(0);
  });

  it('says a server that isn’t receiving', async () => {
    const test = await createMailTest({ smtpGreeting: async () => null });
    await test.configureServer();
    const settings = admin(test);

    const page = await settings.page('main');
    const overview = await settings.overview();

    expect(noticesOf(page)).toEqual([en.server.notReceivingTitle]);
    expect(overview.summary).toBe(en.server.notReceivingSummary);
    expect(overview.attention?.tone).toBe('danger');
  });

  it('saves the name and the limits, a stored value kept among the choices', async () => {
    const test = await createMailTest();
    await test.configureServer();
    await test.services.settings.update({ dailyRecipientLimit: 750 });
    const settings = admin(test);

    expect(JSON.stringify(await settings.page('main'))).toContain('"750"');
    await settings.set('main', { 'daily-recipients': '2000' });
    await settings.set('main', { 'account-domains': false });
    await settings.set('main', { hostname: 'mail.other.org' });

    expect(test.services.settings.get()).toMatchObject({
      dailyRecipientLimit: 2000,
      accountDomains: false,
      hostname: 'mail.other.org',
    });
    expect((await settings.set('main', { hostname: 'not a host' })).status).toBe(422);
  });

  it('sends through a relay once it takes the sign-in, its password kept to itself', async () => {
    const smtp: { failure: string | null } = { failure: '535 No' };
    const test = await createMailTest({ smtpCheck: async () => smtp.failure });
    await test.configureServer();
    const settings = admin(test);
    const input = {
      outbound: 'relay',
      host: 'relay.test',
      port: 587,
      security: 'starttls',
      username: 'u',
      password: 'relay-secret',
    };

    expect((await settings.act('set-delivery', { input })).status).toBe(422);
    smtp.failure = null;
    const done = await settings.act('set-delivery', { input });

    expect(done.result?.message).toBe(en.server.nowRelay);
    expect(test.services.settings.get().relay?.password).toBe('relay-secret');
    expect(JSON.stringify(await settings.page('main'))).not.toContain('relay-secret');
    expect(JSON.stringify(test.activities)).not.toContain('relay-secret');
    await settings.act('set-delivery', { input: { outbound: 'direct' } });
    expect(test.services.settings.get().outbound).toBe('direct');
  });

  it('keeps the hosts of the network linked mailboxes may reach', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const settings = admin(test);

    expect((await settings.set('main', { 'allowed-hosts': ['a b'] })).status).toBe(422);
    await settings.set('main', { 'allowed-hosts': ['NAS.local.', '192.168.1.9'] });

    expect(test.services.settings.get().allowedHosts).toEqual(['nas.local', '192.168.1.9']);
  });

  it('shows the queue, retries an email and stops trying', async () => {
    const test = await createMailTest();
    const mailbox = await test.hostedMailbox(ADA, 'ada@example.org');
    test.dns.setMx('elsewhere.net', 'mx.elsewhere.net');
    test.dns.setA('mx.elsewhere.net', '198.51.100.7');
    test.answers.set('198.51.100.7', (mail) => ({
      accepted: [],
      rejected: mail.envelope.to.map((address) => ({
        address,
        response: '451 Later',
        permanent: false,
      })),
    }));
    const draft = await writeDraft(test, ADA, mailbox.id, {
      from: 'ada@example.org',
      to: [{ address: 'bob@elsewhere.net', name: null }],
      subject: 'Hello',
      html: '<p>Hi</p>',
    });
    test.services.sending.send(mailbox, draft.id, ADA, null);
    await test.leave();
    await test.services.outbound.idle();
    const settings = admin(test);

    const [item] = listOf(await settings.page('main'), 'queue').items;
    expect(item).toMatchObject({ title: 'Hello', status: { label: en.server.states.delayed } });
    const of = item?.id as string;
    const page = await settings.page('queue-item', { of });
    expect(listOf(page, 'recipients').items[0]?.description).toContain('451 Later');
    expect(actionsOf(page)).toEqual(['retry', 'stop-trying']);

    expect((await settings.act('retry', {}, { of })).status).toBe(200);
    const stopped = await settings.act('stop-trying', {}, { of });
    expect(stopped.result?.message).toBe(en.server.removedFromQueue);
    expect(await settings.pageStatus('queue-item', { of })).toBe(404);
  });

  it('makes, changes and deletes the hosted mailboxes', async () => {
    const test = await createMailTest();
    await test.verifiedDomain();
    const settings = admin(test);

    const made = await settings.act('create-mailbox', {
      input: {
        owner: [GRACE],
        local: 'grace',
        domain: 'example.org',
        name: '',
        quota: 1024 ** 3,
        aliases: ['hopper@example.org'],
      },
    });
    expect(made.result?.message).toBe(en.server.mailboxCreated);
    const [row] = test.services.mailboxes.owned(GRACE);
    expect(row).toMatchObject({ quotaBytes: 1024 ** 3, aliases: ['hopper@example.org'] });
    const of = row?.id as string;

    expect(listOf(await settings.page('main'), 'hosted').items).toHaveLength(1);
    const item = { list: 'mailboxes', item: of };
    await settings.set('mailboxes', { quota: null }, { item });
    await settings.set('mailboxes', { aliases: [] }, { item });
    expect(test.services.mailboxes.require(of)).toMatchObject({ quotaBytes: null, aliases: [] });
    const bad = await settings.set('mailboxes', { aliases: ['x@nowhere.test'] }, { item });
    expect(bad.status).toBe(422);
    expect((await settings.list('mailboxes', 'mailboxes', 'nobody')).items).toEqual([]);

    await settings.act('delete-mailbox', { in: item });
    expect(test.services.mailboxes.find(of)).toBeUndefined();
  });

  it('adds a domain of the server’s', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const settings = admin(test);

    const { result } = await settings.act('add-domain', {
      input: { name: 'example.org', 'address-policy': 'everyone' },
    });

    expect(test.services.domains.get(result?.goTo?.of as string)).toMatchObject({
      ownerId: null,
      addressPolicy: 'everyone',
    });
    expect(listOf(await settings.page('main'), 'domains').items[0]?.description).toBe(
      en.server.thisServers,
    );
  });

  it('is not the account’s to call', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    expect(await settings.pageStatus('queue-item', { of: 'x' })).toBe(404);
    expect((await settings.act('run-checks')).status).toBe(404);
  });
});
