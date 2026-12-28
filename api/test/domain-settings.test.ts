import { describe, expect, it } from 'vitest';
import { domainNameOf } from '../src/modules/settings-pages/domain.settings';
import { en } from '../src/translations/en';
import { ADA, createMailTest, GRACE } from './support/mail-test-app';
import { actionsOf, listOf, noticesOf, settingsOf } from './support/settings';

async function added() {
  const test = await createMailTest();
  await test.configureServer();
  const settings = settingsOf(test);
  const { result } = await settings.act('add-domain', {
    input: { name: 'https://Ada.test/contact' },
  });
  const of = result?.goTo?.of as string;
  return { test, settings, of };
}

describe('a domain’s settings', () => {
  it('takes a domain out of what was pasted', () => {
    expect(domainNameOf(' ada@Example.ORG ')).toBe('example.org');
    expect(domainNameOf('https://www.example.org:8/x?y')).toBe('www.example.org');
  });

  it('adds one, refusing what is no domain or already there', async () => {
    const { test, settings, of } = await added();

    expect(test.services.domains.get(of).name).toBe('ada.test');
    expect((await settings.act('add-domain', { input: { name: 'ada' } })).status).toBe(422);
    expect((await settings.act('add-domain', { input: { name: 'ada.test' } })).status).toBe(422);
  });

  it('shows the records to copy while pending, then none once ready', async () => {
    const { test, settings, of } = await added();

    const pending = await settings.page('domain', { of });
    expect(pending.refreshAfter).toBe(30);
    expect(noticesOf(pending)).toEqual([en.domain.found(0, 4)]);
    expect(listOf(pending, 'addresses').actions?.[0]?.disabled).toBe(en.domain.availableWhenReady);

    test.publish(test.services.domains.get(of));
    await test.services.domains.check(of, ADA);
    const ready = await settings.page('domain', { of });

    expect(ready.refreshAfter).toBeUndefined();
    expect(noticesOf(ready)).toEqual([]);
    expect(actionsOf(ready)).toEqual(
      expect.arrayContaining(['check-domain', 'rotate-key', 'delete-domain', 'create-address']),
    );
  });

  it('says a record failing, in the reader’s language', async () => {
    const { test, settings, of } = await added();
    test.publish(test.services.domains.get(of));
    await test.services.domains.check(of, ADA);
    test.dns.setTxt('ada.test', 'v=spf1 -all');
    await test.services.domains.check(of, ADA);

    const page = await settings.page('domain', { of, locale: 'fr' });

    expect(noticesOf(page)[0]).toBe('Un enregistrement est à revoir');
    expect(JSON.stringify(page)).toContain('Mauvaise valeur');
  });

  it('gives the zone file, a new key, and removes the domain once empty', async () => {
    const { test, settings, of } = await added();

    const zone = await settings.download('download-zone', { of });
    expect(zone.headers.get('content-disposition')).toContain('ada.test.zone');
    expect(await zone.text()).toContain('ada.test.\t3600\tIN\tMX');

    const rotated = await settings.act('rotate-key', {}, { of });
    expect(rotated.result?.message).toBe(en.domain.keyCreated);

    const removed = await settings.act('delete-domain', {}, { of });
    expect(removed.result?.goTo).toEqual({ page: 'main' });
    expect(test.services.domains.list()).toEqual([]);
  });

  it('is the account’s own only, and read-only to administrators', async () => {
    const { test, settings, of } = await added();
    const others = settingsOf(test, GRACE);
    const administration = settingsOf(test, GRACE, 'administration');

    expect(await others.pageStatus('domain', { of })).toBe(404);
    expect((await others.act('delete-domain', {}, { of })).status).toBe(404);
    expect((await others.download('download-zone', { of })).status).toBe(404);

    const seen = await administration.page('domain', { of });
    expect(noticesOf(seen)[0]).toBe(en.domain.ownerOnly);
    expect(actionsOf(seen)).not.toContain('delete-domain');
    expect((await administration.act('delete-domain', {}, { of })).status).toBe(403);
    expect((await settings.page('domain', { of })).title).toBe('ada.test');
  });

  it('opens a domain of the server to everyone, from the administration only', async () => {
    const test = await createMailTest();
    const domain = await test.verifiedDomain();
    const administration = settingsOf(test, ADA, 'administration');

    const set = await administration.set(
      'domain',
      { 'address-policy': 'everyone' },
      { of: domain.id },
    );

    expect(set.status).toBe(200);
    expect(test.services.domains.get(domain.id).addressPolicy).toBe('everyone');
    expect(await settingsOf(test).pageStatus('domain', { of: domain.id })).toBe(404);
  });

  it('warns of a server without a name, and refuses accounts that may not add', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    expect((await settings.act('add-domain', { input: { name: 'ada.test' } })).status).toBe(403);
    await test.services.domains.create({ name: 'ada.test' }, ADA);
    const [domain] = test.services.domains.list();
    const page = await settings.page('domain', { of: domain?.id });

    expect(noticesOf(page)).toContain(en.domain.noName);
  });
});
