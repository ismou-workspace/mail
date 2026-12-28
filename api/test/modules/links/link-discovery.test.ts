import { describe, expect, it } from 'vitest';
import { discoverServers } from '../../../src/modules/links/link-discovery';
import { createFakeDns } from '../../support/fake-dns';

const CONFIG = `<clientConfig><emailProvider id="x.test">
  <incomingServer type="imap"><hostname>imap.x.test</hostname><port>143</port><socketType>plain</socketType><username>%EMAILLOCALPART%</username></incomingServer>
  <incomingServer type="imap"><hostname>secure.x.test</hostname><port>993</port><socketType>SSL</socketType><username>%EMAILLOCALPART%</username></incomingServer>
  <outgoingServer type="smtp"><hostname>smtp.x.test</hostname><port>587</port><socketType>STARTTLS</socketType></outgoingServer>
</emailProvider></clientConfig>`;

function fetchOf(answers: Record<string, string>) {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(String(url));
    const body = answers[String(url)];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  }) as unknown as typeof globalThis.fetch;
  return { fetch, asked };
}

describe('discovering the servers of an address', () => {
  it('refuses the providers that take no password, by domain or by MX', async () => {
    const dns = createFakeDns();
    dns.setMx('corp.test', 'corp-test.mail.protection.outlook.com.');
    const { fetch, asked } = fetchOf({});

    const byDomain = await discoverServers('ada@outlook.com', { dns: dns.resolver, fetch });
    const byMx = await discoverServers('ada@corp.test', { dns: dns.resolver, fetch });

    expect(byDomain).toEqual({
      imap: null,
      smtp: null,
      username: null,
      oauthOnly: 'Microsoft',
      advice: null,
    });
    expect(byMx.oauthOnly).toBe('Microsoft');
    expect(asked).toEqual([]);
  });

  it('reads the autoconfig file: encrypted servers first, the username filled in', async () => {
    const { fetch, asked } = fetchOf({
      'https://autoconfig.thunderbird.net/v1.1/x.test': CONFIG,
    });

    const found = await discoverServers('ada@x.test', { dns: createFakeDns().resolver, fetch });

    expect(found).toEqual({
      imap: { host: 'secure.x.test', port: 993, security: 'tls' },
      smtp: { host: 'smtp.x.test', port: 587, security: 'starttls' },
      username: 'ada',
      oauthOnly: null,
      advice: null,
    });
    expect(asked).toEqual(['https://autoconfig.thunderbird.net/v1.1/x.test']);
  });

  it('ignores a file that is no configuration, and one naming a bad host or port', async () => {
    const bad = `<clientConfig><incomingServer type="imap"><hostname>not a host</hostname><port>993</port></incomingServer>
      <outgoingServer type="smtp"><hostname>smtp.x.test</hostname><port>70000</port></outgoingServer></clientConfig>`;
    const { fetch } = fetchOf({
      'https://autoconfig.thunderbird.net/v1.1/x.test': '<html>login</html>',
      'https://autoconfig.x.test/mail/config-v1.1.xml?emailaddress=ada%40x.test': bad,
    });

    const found = await discoverServers('ada@x.test', { dns: createFakeDns().resolver, fetch });

    expect(found.imap).toEqual({ host: 'imap.x.test', port: 993, security: 'tls' });
    expect(found.smtp).toEqual({ host: 'smtp.x.test', port: 465, security: 'tls' });
  });

  it('follows an autoconfig redirect itself, through the same guarded fetch', async () => {
    const asked: string[] = [];
    const fetch = (async (url: string, init?: RequestInit) => {
      asked.push(url);
      expect(init?.redirect).toBe('manual');
      if (url.startsWith('https://autoconfig.thunderbird.net'))
        return new Response(null, { status: 302, headers: { location: '/moved' } });
      return new Response(CONFIG);
    }) as unknown as typeof globalThis.fetch;

    const found = await discoverServers('ada@x.test', { dns: createFakeDns().resolver, fetch });

    expect(found.imap?.host).toBe('secure.x.test');
    expect(asked[1]).toBe('https://autoconfig.thunderbird.net/moved');
  });

  it('says a Gmail mailbox, by domain or by MX, takes an app password', async () => {
    const dns = createFakeDns();
    dns.setMx('corp.test', 'aspmx.l.google.com.');
    const { fetch } = fetchOf({});

    const byDomain = await discoverServers('ada@gmail.com', { dns: dns.resolver, fetch });
    const byMx = await discoverServers('ada@corp.test', { dns: dns.resolver, fetch });

    expect([byDomain.advice, byMx.advice]).toEqual(['gmail', 'gmail']);
  });

  it('falls back on the SRV records, then on the usual names', async () => {
    const dns = createFakeDns();
    const withSrv = {
      ...dns.resolver,
      srv: async (name: string) => {
        if (name === '_imaps._tcp.x.test') {
          return [
            { name: 'far.mail.test.', port: 993, priority: 20 },
            { name: 'Near.mail.test.', port: 993, priority: 10 },
          ];
        }
        throw Object.assign(new Error('missing'), { code: 'ENODATA' });
      },
    };
    const { fetch } = fetchOf({});

    const found = await discoverServers('ada@x.test', { dns: withSrv, fetch });

    expect(found.imap).toEqual({ host: 'near.mail.test', port: 993, security: 'tls' });
    expect(found.smtp).toEqual({ host: 'smtp.x.test', port: 465, security: 'tls' });
    expect(found.username).toBe('ada@x.test');
  });
});
