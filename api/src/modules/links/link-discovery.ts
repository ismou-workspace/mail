import type { MailServerEndpoint, MailTlsMode } from '@ismou-workspace/mail-contracts/api';
import { type DnsResolver, normalizeName, orNone } from '../dns/dns-resolver';
import { domainOf } from '../mailboxes/mailbox.service';

export interface LinkDiscovery {
  imap: MailServerEndpoint | null;
  smtp: MailServerEndpoint | null;
  username: string | null;
  /** The provider's name, when it only lets apps in through its own sign-in. */
  oauthOnly: string | null;
  /** What the person must do first with this provider: Gmail takes an app password only. */
  advice: 'gmail' | null;
}

const GMAIL = { domains: /^(gmail|googlemail)\.com$/, mx: /\.(google|googlemail)\.com$/ };

/** Providers whose IMAP takes no password any more (OAuth only): they can't be linked here. */
const OAUTH_ONLY: { name: string; domains: RegExp; mx: RegExp }[] = [
  {
    name: 'Microsoft',
    domains: /^(outlook|hotmail|live|msn)\.[a-z.]+$/,
    mx: /\.(mail\.protection\.outlook\.com|olc\.protection\.outlook\.com)$/,
  },
];

const AUTOCONFIG_TIMEOUT_MS = 8000;
/** A provider's autoconfig file is a few kilobytes. */
export const AUTOCONFIG_MAX_BYTES = 256 * 1024;
const AUTOCONFIG_MAX_REDIRECTS = 3;

const isHostname = (value: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value);

function securityOf(socketType: string | undefined): MailTlsMode {
  const value = socketType?.toUpperCase();
  if (value === 'SSL') return 'tls';
  if (value === 'STARTTLS') return 'starttls';
  return 'none';
}

interface ServerEntry {
  endpoint: MailServerEndpoint;
  username: string | null;
}

/** The first server of a type in a Thunderbird autoconfig file (`config-v1.1.xml`). */
function serverOf(
  xml: string,
  tag: 'incomingServer' | 'outgoingServer',
  type: 'imap' | 'smtp',
  address: string,
): ServerEntry | null {
  const pattern = new RegExp(`<${tag}[^>]*type="${type}"[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
  const entries = [...xml.matchAll(pattern)].map((match) => {
    const body = match[1] ?? '';
    const field = (name: string) =>
      new RegExp(`<${name}>\\s*([^<]+?)\\s*</${name}>`, 'i').exec(body)?.[1];
    const host = field('hostname')?.toLowerCase();
    const port = Number(field('port'));
    const username = field('username');
    if (!host || !isHostname(host) || !Number.isInteger(port) || port <= 0 || port > 65_535)
      return null;
    return {
      endpoint: { host, port, security: securityOf(field('socketType')) },
      username: username
        ? username
            .replace('%EMAILADDRESS%', address)
            .replace('%EMAILLOCALPART%', address.slice(0, address.lastIndexOf('@')))
            .replace('%EMAILDOMAIN%', domainOf(address))
        : null,
    };
  });
  // Encrypted servers first.
  return (
    entries
      .filter((entry) => entry !== null)
      .sort(
        (left, right) =>
          Number(left.endpoint.security === 'none') - Number(right.endpoint.security === 'none'),
      )[0] ?? null
  );
}

/** `fetch` checks each address and follows no redirect (`createGuardedFetch`): each is asked here. */
async function autoconfig(url: string, fetch: typeof globalThis.fetch): Promise<string | null> {
  try {
    const signal = AbortSignal.timeout(AUTOCONFIG_TIMEOUT_MS);
    let target = url;
    for (let redirects = 0; redirects <= AUTOCONFIG_MAX_REDIRECTS; redirects += 1) {
      const response = await fetch(target, { signal, redirect: 'manual' });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        target = new URL(location, target).href;
        continue;
      }
      if (!response.ok) return null;
      const text = await response.text();
      return text.includes('clientConfig') ? text : null;
    }
    return null;
  } catch {
    return null;
  }
}

async function srvEndpoint(
  dns: DnsResolver,
  name: string,
  security: MailTlsMode,
): Promise<MailServerEndpoint | null> {
  const records = await orNone(dns.srv(name)).catch(() => []);
  const best = records
    .filter((record) => record.name && record.name !== '.')
    .sort((left, right) => left.priority - right.priority)[0];
  return best ? { host: normalizeName(best.name), port: best.port, security } : null;
}

/**
 * An address's IMAP and SMTP servers, guessed as mail clients do: Thunderbird's database of
 * providers, the domain's own autoconfig file, its SRV records (RFC 6186), then common names.
 * Only the address's domain leaves the server.
 */
export async function discoverServers(
  address: string,
  { dns, fetch }: { dns: DnsResolver; fetch: typeof globalThis.fetch },
): Promise<LinkDiscovery> {
  const domain = domainOf(address);
  const mx = (await orNone(dns.mx(domain)).catch(() => [])).map((record) =>
    normalizeName(record.exchange),
  );
  const oauth = OAUTH_ONLY.find(
    (provider) => provider.domains.test(domain) || mx.some((host) => provider.mx.test(host)),
  );
  if (oauth) {
    return { imap: null, smtp: null, username: null, oauthOnly: oauth.name, advice: null };
  }
  const advice =
    GMAIL.domains.test(domain) || mx.some((host) => GMAIL.mx.test(host)) ? 'gmail' : null;

  const sources = [
    `https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`,
    `https://autoconfig.${domain}/mail/config-v1.1.xml?emailaddress=${encodeURIComponent(address)}`,
  ];
  for (const source of sources) {
    const xml = await autoconfig(source, fetch);
    if (!xml) continue;
    const imap = serverOf(xml, 'incomingServer', 'imap', address);
    const smtp = serverOf(xml, 'outgoingServer', 'smtp', address);
    if (imap || smtp) {
      return {
        imap: imap?.endpoint ?? null,
        smtp: smtp?.endpoint ?? null,
        username: imap?.username ?? smtp?.username ?? address,
        oauthOnly: null,
        advice,
      };
    }
  }

  const imap =
    (await srvEndpoint(dns, `_imaps._tcp.${domain}`, 'tls')) ??
    (await srvEndpoint(dns, `_imap._tcp.${domain}`, 'starttls'));
  const smtp =
    (await srvEndpoint(dns, `_submissions._tcp.${domain}`, 'tls')) ??
    (await srvEndpoint(dns, `_submission._tcp.${domain}`, 'starttls'));
  return {
    imap: imap ?? { host: `imap.${domain}`, port: 993, security: 'tls' },
    smtp: smtp ?? { host: `smtp.${domain}`, port: 465, security: 'tls' },
    username: address,
    oauthOnly: null,
    advice,
  };
}
