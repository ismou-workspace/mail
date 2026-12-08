import type { ProviderEntity } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import type { MailDomain } from '@ismou-workspace/mail-contracts/api';
import { MAIL_API_PATHS } from '@ismou-workspace/mail-contracts/api';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  GRACE,
  HOSTNAME,
  json,
  PROVIDED_MAILBOXES,
  providedEntity,
  SERVER_IP,
} from './support/mail-test-app';

const recordOf = (domain: MailDomain, kind: string) =>
  domain.records.find((record) => record.kind === kind);

describe('mail domains', () => {
  it('stay pending until every record mail providers require checks', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const domain = await test.services.domains.create(
      { name: DOMAIN, addressPolicy: 'administrators' },
      ADA,
    );
    expect(domain.status).toBe('pending');
    expect(domain.dkimSelector).toMatch(/^ismou\d{6}$/);
    expect(recordOf(domain, 'mx')).toMatchObject({
      required: true,
      type: 'MX',
      name: DOMAIN,
      value: HOSTNAME,
      status: 'error',
    });
    expect(recordOf(domain, 'spf')).toMatchObject({ value: 'v=spf1 mx -all', status: 'error' });
    expect(recordOf(domain, 'dkim')?.name).toBe(`${domain.dkimSelector}._domainkey.${DOMAIN}`);
    expect(recordOf(domain, 'dkim')?.value).toMatch(/^v=DKIM1; k=rsa; p=[A-Za-z0-9+/=]{300,}$/);
    expect(recordOf(domain, 'dmarc')).toMatchObject({ name: `_dmarc.${DOMAIN}`, status: 'error' });
    // The reverse DNS of the server's address names it: that one already checks.
    expect(recordOf(domain, 'reverse-dns')).toMatchObject({
      type: 'PTR',
      name: '10.113.0.203.in-addr.arpa',
      status: 'ok',
    });
    expect(recordOf(domain, 'mta-sts')).toMatchObject({ required: false, status: 'warning' });

    test.publish(domain);
    const verified = await test.services.domains.check(domain.id, ADA);
    expect(verified.status).toBe('verified');
    expect(verified.verifiedAt).not.toBeNull();
    expect(test.activities.map(({ action }) => action)).toEqual([
      'mail:domain-added',
      'mail:domain-verified',
    ]);
  });

  it('evaluates SPF as receivers do: a record that leaves the server out fails', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const domain = await test.services.domains.create({ name: DOMAIN }, ADA);
    test.publish(domain);
    test.dns.setTxt(DOMAIN, 'v=spf1 ip4:198.51.100.1 -all');
    const checked = await test.services.domains.check(domain.id, ADA);
    expect(recordOf(checked, 'spf')).toMatchObject({
      status: 'error',
      message: expect.stringContaining(SERVER_IP),
    });
    expect(checked.status).toBe('pending');

    test.dns.setTxt(DOMAIN, 'v=spf1 +all');
    expect(recordOf(await test.services.domains.check(domain.id, ADA), 'spf')?.message).toContain(
      'any server',
    );
  });

  it('requires the reverse DNS of the sending address to name the server', async () => {
    const test = await createMailTest();
    await test.configureServer();
    test.dns.setPtr(SERVER_IP, 'static.203-0-113-10.host.example');
    const domain = await test.services.domains.create({ name: DOMAIN }, ADA);
    test.publish(domain);
    const checked = await test.services.domains.check(domain.id, ADA);
    expect(recordOf(checked, 'reverse-dns')?.status).toBe('error');
    expect(checked.status).toBe('pending');
  });

  it('accepts a DMARC policy inherited from the organization, and warns about p=none', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const domain = await test.services.domains.create({ name: `news.${DOMAIN}` }, ADA);
    test.publish(domain);
    test.dns.delete(`_dmarc.news.${DOMAIN}`);
    test.dns.setTxt(`_dmarc.${DOMAIN}`, 'v=DMARC1; p=none');
    const checked = await test.services.domains.check(domain.id, ADA);
    expect(recordOf(checked, 'dmarc')).toMatchObject({
      status: 'warning',
      message: expect.stringContaining(`Inherited from ${DOMAIN}`),
    });
    expect(checked.status).toBe('verified');
  });

  it('keeps sending for a grace period once a record fails, then stops', async () => {
    let now = new Date('2026-12-01T00:00:00Z');
    const test = await createMailTest({ now: () => now });
    const domain = await test.verifiedDomain();
    test.dns.delete(`_dmarc.${DOMAIN}`);
    const degraded = await test.services.domains.check(domain.id, null);
    expect(degraded.status).toBe('degraded');
    expect(test.services.domains.canSend(domain.id)).toBe(true);
    now = new Date('2026-12-04T01:00:00Z');
    expect(test.services.domains.canSend(domain.id)).toBe(false);
    test.publish(degraded);
    expect((await test.services.domains.check(domain.id, null)).status).toBe('verified');
    expect(test.services.domains.canSend(domain.id)).toBe(true);
  });

  it('rotates its DKIM key once the new one is published', async () => {
    const test = await createMailTest();
    const domain = await test.verifiedDomain();
    const rotating = await test.services.domains.rotateKey(domain.id, ADA);
    const next = rotating.records.find((record) => record.kind === 'dkim' && !record.required);
    expect(next?.status).toBe('warning');
    // Until it is published, the old key signs.
    expect(rotating.dkimSelector).toBe(domain.dkimSelector);
    test.dns.setTxt(next?.name ?? '', next?.value ?? '');
    const rotated = await test.services.domains.check(domain.id, ADA);
    expect(rotated.dkimSelector).toBe(next?.name.split('.')[0]);
    expect(rotated.records.filter((record) => record.kind === 'dkim')).toHaveLength(1);
    expect(rotated.status).toBe('verified');
  });

  it('show each account its own, administrators every one, and refuse going while used', async () => {
    const test = await createMailTest();
    const domain = await test.verifiedDomain();
    await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
    const grace = test.signIn(GRACE);
    const own = await json<{ domains: MailDomain[] }>(
      test.send(grace, 'GET', MAIL_API_PATHS.domains),
    );
    expect(own.domains).toEqual([]);
    const path = MAIL_API_PATHS.domain.replace(':domainId', domain.id);
    expect((await test.send(grace, 'GET', path)).status).toBe(404);
    const admin = test.signIn(ADA, { administrator: true });
    const { domains } = await json<{ domains: MailDomain[] }>(
      test.send(admin, 'GET', MAIL_API_PATHS.domains),
    );
    expect(domains).toMatchObject([{ name: DOMAIN, mailboxes: 1, ownerId: null }]);
    expect((await test.send(admin, 'DELETE', path)).status).toBe(409);
  });

  it('let an account set up its own domain, then make its addresses there', async () => {
    const test = await createMailTest();
    await test.configureServer();
    test.dns.setNs('grace.dev', 'ada.ns.cloudflare.com', 'bob.ns.cloudflare.com');
    const grace = test.signIn(GRACE);
    const capabilities = await json<{ ownDomains: boolean }>(
      test.send(grace, 'GET', MAIL_API_PATHS.capabilities),
    );
    expect(capabilities.ownDomains).toBe(true);
    expect(
      (await test.send(grace, 'POST', MAIL_API_PATHS.domains, { name: 'x.org', platform: true }))
        .status,
    ).toBe(403);

    const created = await json<MailDomain>(
      test.send(grace, 'POST', MAIL_API_PATHS.domains, { name: 'grace.dev' }),
    );
    expect(created).toMatchObject({
      ownerId: GRACE,
      zone: 'grace.dev',
      status: 'pending',
      dnsHost: { name: 'Cloudflare', url: 'https://dash.cloudflare.com/' },
    });
    test.publish(created);
    const checkPath = MAIL_API_PATHS.domainCheck.replace(':domainId', created.id);
    // Checked a moment ago: answered as it was.
    expect((await json<MailDomain>(test.send(grace, 'POST', checkPath))).status).toBe('pending');
    const verified = await test.services.domains.check(created.id, GRACE);
    expect(verified.status).toBe('verified');

    // Its owner makes addresses there, and no one else does.
    const mailbox = await json<ProviderEntity>(
      test.provider('POST', PROVIDED_MAILBOXES, {
        ownerId: GRACE,
        body: { address: 'hello@grace.dev', name: null },
      }),
    );
    expect(mailbox.data).toMatchObject({ address: 'hello@grace.dev' });
    expect(
      (
        await test.provider('POST', PROVIDED_MAILBOXES, {
          ownerId: ADA,
          body: { address: 'ada@grace.dev', name: null },
        })
      ).status,
    ).toBe(403);
    // Its first mailbox answers for the domain.
    expect(test.services.domains.find(created.id)?.postmasterMailboxId).toBe(mailbox.id);
    expect(
      (
        await test.provider('DELETE', providedEntity(MAILBOX_TYPE_ID, mailbox.id), {
          ownerId: GRACE,
        })
      ).status,
    ).toBe(204);
  });

  it('go to whoever publishes its own key first', async () => {
    const test = await createMailTest();
    await test.configureServer();
    const squatter = await test.services.domains.create({ name: 'grace.dev' }, ADA);
    const owner = await test.services.domains.create({ name: 'grace.dev' }, GRACE);
    await expect(test.services.domains.create({ name: 'grace.dev' }, GRACE)).rejects.toThrow(
      'being set up',
    );
    test.publish(owner);
    expect((await test.services.domains.check(owner.id, GRACE)).status).toBe('verified');
    expect(test.services.domains.find(squatter.id)).toBeUndefined();
    await expect(test.services.domains.create({ name: 'grace.dev' }, ADA)).rejects.toThrow(
      'already set up',
    );
  });

  it('stay with administrators when they keep them', async () => {
    const test = await createMailTest();
    await test.configureServer({ accountDomains: false });
    const grace = test.signIn(GRACE);
    expect(
      (await json<{ ownDomains: boolean }>(test.send(grace, 'GET', MAIL_API_PATHS.capabilities)))
        .ownDomains,
    ).toBe(false);
    expect(
      (await test.send(grace, 'POST', MAIL_API_PATHS.domains, { name: 'grace.dev' })).status,
    ).toBe(403);
  });

  it('ask the domain’s own name servers, past every cache, the same at each check', async () => {
    const test = await createMailTest();
    await test.configureServer();
    test.dns.setNs('grace.dev', 'ada.ns.cloudflare.com', 'bob.ns.cloudflare.com');
    test.dns.setA('ada.ns.cloudflare.com', '198.51.100.1');
    const zone = test.dns.server('198.51.100.1');
    const domain = await test.services.domains.create({ name: 'grace.dev' }, GRACE);

    // Published at its DNS host: its name servers have the records, while the resolver's caches
    // still hold none (and keep holding none for the TTL of that answer).
    for (const record of domain.records) {
      if (!record.required || record.kind === 'reverse-dns') continue;
      if (record.type === 'MX') zone.setMx(record.name, record.value);
      // The DKIM key behind an alias, as some hosts publish it: its target asked as usual.
      else if (record.kind === 'dkim') {
        zone.setCname(record.name, 'dkim.keys.example.net');
        test.dns.setTxt('dkim.keys.example.net', record.value);
      } else zone.setTxt(record.name, record.value);
    }
    for (let check = 0; check < 3; check++) {
      const checked = await test.services.domains.check(domain.id, GRACE);
      expect(checked.status).toBe('verified');
    }

    // Its name servers out of reach (port 53 closed outward): the resolver answers.
    const other = await test.services.domains.create({ name: 'ada.dev' }, ADA);
    test.dns.setNs('ada.dev', 'ns1.unreachable.example');
    test.dns.setA('ns1.unreachable.example', '198.51.100.9');
    test.publish(other);
    expect((await test.services.domains.check(other.id, ADA)).status).toBe('verified');
  });
});
