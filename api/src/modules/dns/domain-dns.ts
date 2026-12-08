import { type DnsResolver, isMissing, normalizeName, orNone } from './dns-resolver';

/** Whether `name` is `zone` or lies in it. */
export function inZone(name: string, zone: string): boolean {
  const normalized = normalizeName(name);
  return normalized === zone || normalized.endsWith(`.${zone}`);
}

/** The name servers asked at most: enough for one to answer. */
const MAX_SERVERS = 4;

export interface DomainDns {
  /** The zone holding the domain's records (the closest name with name servers), if found. */
  zone: string | null;
  /** Its name servers, sorted. */
  nameServers: string[];
  /** Asks the zone's own servers about the names in it, `dns` about the others. */
  resolver: DnsResolver;
}

/** The zone of `domain`: the closest name with name servers, up to `registrable` (a subdomain may be delegated). */
async function closestZone(dns: DnsResolver, domain: string, registrable: string) {
  const top = normalizeName(registrable);
  let candidate = normalizeName(domain);
  for (;;) {
    const nameServers = await orNone(dns.ns(candidate)).catch(() => []);
    if (nameServers.length > 0) {
      return { zone: candidate, nameServers: nameServers.map(normalizeName).sort() };
    }
    if (candidate === top || !candidate.includes('.')) return null;
    candidate = candidate.slice(candidate.indexOf('.') + 1);
  }
}

/**
 * The domain's DNS as its own name servers hold it. A recursive resolver answers from caches,
 * several of them behind one address, each holding what it last saw for as long as its TTL
 * says ("no such record" included): while records are being published, some caches have them
 * and others don't, and checks flip between the two. The zone's own servers have no cache:
 * what is published shows at once, the same at every check.
 *
 * Names outside the zone (the server's, a relay's SPF, reverse DNS, blocklists) are asked of
 * `dns`, as are a CNAME's targets; and every name when the zone's servers can't be reached
 * (port 53 closed outward), so a check never fails for that alone.
 */
export async function domainDns(
  dns: DnsResolver,
  domain: string,
  registrable: string,
): Promise<DomainDns> {
  const found = await closestZone(dns, domain, registrable);
  if (!found) return { zone: null, nameServers: [], resolver: dns };
  const { zone, nameServers } = found;
  const addresses = [
    ...new Set(
      (
        await Promise.all(
          nameServers.slice(0, MAX_SERVERS).map((server) => orNone(dns.a(server)).catch(() => [])),
        )
      ).flat(),
    ),
  ];
  if (addresses.length === 0) return { zone, nameServers, resolver: dns };
  const own = dns.using(addresses);

  async function ask<T>(
    name: string,
    question: (resolver: DnsResolver, name: string) => Promise<T>,
  ): Promise<T> {
    if (!inZone(name, zone)) return question(dns, name);
    try {
      return await question(own, name);
    } catch (error) {
      // Not reached (a timeout, a refusal): asked as everyone does.
      if (!isMissing(error)) return question(dns, name);
      // An alias: its target lies elsewhere.
      const [target] = await own.cname(name).catch(() => []);
      if (target) return question(dns, target);
      throw error;
    }
  }

  const resolver: DnsResolver = {
    mx: (name) => ask(name, (asked, at) => asked.mx(at)),
    txt: (name) => ask(name, (asked, at) => asked.txt(at)),
    a: (name) => ask(name, (asked, at) => asked.a(at)),
    aaaa: (name) => ask(name, (asked, at) => asked.aaaa(at)),
    reverse: (address) => dns.reverse(address),
    srv: (name) => ask(name, (asked, at) => asked.srv(at)),
    ns: (name) => dns.ns(name),
    cname: (name) => ask(name, (asked, at) => asked.cname(at)),
    raw: (name, rrtype) => ask(name, (asked, at) => asked.raw(at, rrtype)),
    using: (servers) => dns.using(servers),
  };
  return { zone, nameServers, resolver };
}
