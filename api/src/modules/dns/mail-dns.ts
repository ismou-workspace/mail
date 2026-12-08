import ipaddr from 'ipaddr.js';
import { type DnsResolver, normalizeName, orNone } from './dns-resolver';

/** The addresses the server sends from: its host name's, IPv4 only when it sends over IPv4 only. */
export async function sendingAddresses(
  dns: DnsResolver,
  hostname: string,
  ipv4Only: boolean,
): Promise<{ ipv4: string[]; ipv6: string[] }> {
  const [ipv4, ipv6] = await Promise.all([
    orNone(dns.a(hostname)),
    ipv4Only ? Promise.resolve([]) : orNone(dns.aaaa(hostname)),
  ]);
  return { ipv4, ipv6 };
}

/** The name an address's PTR record lies at (`4.3.2.1.in-addr.arpa`, `…ip6.arpa`). */
export function reverseName(address: string): string {
  const parsed = ipaddr.parse(address);
  if (parsed.kind() === 'ipv4') {
    return `${parsed.toByteArray().reverse().join('.')}.in-addr.arpa`;
  }
  const nibbles = (parsed as ipaddr.IPv6)
    .toByteArray()
    .flatMap((byte) => [byte >> 4, byte & 15])
    .map((nibble) => nibble.toString(16));
  return `${nibbles.reverse().join('.')}.ip6.arpa`;
}

/** An address's octets (or nibbles) reversed: how DNS blocklists are asked about it. */
const blocklistLabel = (address: string) =>
  reverseName(address).replace(/\.(in-addr|ip6)\.arpa$/, '');

export interface ReverseDnsCheck {
  /** `ok`: it names the host; `warning`: another name, resolving back; `error`: neither. */
  status: 'ok' | 'warning' | 'error';
  names: string[];
}

/**
 * Whether an address's reverse DNS names `hostname` and resolves back to it (forward-confirmed
 * reverse DNS): Gmail refuses mail from addresses without one.
 */
export async function checkReverseDns(
  dns: DnsResolver,
  address: string,
  hostname: string,
): Promise<ReverseDnsCheck> {
  const names = (await orNone(dns.reverse(address))).map(normalizeName);
  const family = ipaddr.parse(address).kind();
  const confirmed: string[] = [];
  for (const name of names) {
    const addresses = await orNone(family === 'ipv4' ? dns.a(name) : dns.aaaa(name));
    if (
      addresses.some((found) => ipaddr.parse(found).toString() === ipaddr.parse(address).toString())
    ) {
      confirmed.push(name);
    }
  }
  if (confirmed.includes(normalizeName(hostname))) return { status: 'ok', names };
  return { status: confirmed.length > 0 ? 'warning' : 'error', names };
}

/**
 * The blocklists listing an address. A blocklist answers with an address in 127.0.0.0/8 when it
 * lists it; a 127.255.255.x answer says the query was refused, which lists nothing.
 */
export async function blocklistsListing(
  dns: DnsResolver,
  address: string,
  blocklists: readonly string[],
): Promise<string[]> {
  const label = blocklistLabel(address);
  const listings = await Promise.all(
    blocklists.map(async (blocklist) => {
      try {
        const answers = await orNone(dns.a(`${label}.${blocklist}`));
        return answers.some((answer) => answer.startsWith('127.') && !answer.startsWith('127.255.'))
          ? blocklist
          : null;
      } catch {
        return null;
      }
    }),
  );
  return listings.filter((listing): listing is string => listing !== null);
}
