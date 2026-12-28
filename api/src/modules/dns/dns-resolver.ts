import { Resolver } from 'node:dns/promises';

export interface MxRecord {
  exchange: string;
  priority: number;
}

/**
 * What the app asks the DNS: one interface for its checks, its deliveries and mailauth's, so
 * tests answer for the whole Internet. Missing names and records reject with `ENOTFOUND` or
 * `ENODATA`, as Node's resolver does.
 */
export interface DnsResolver {
  mx(name: string): Promise<MxRecord[]>;
  /** Each record's strings, joined. */
  txt(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
  /** The names an address's reverse DNS gives. */
  reverse(address: string): Promise<string[]>;
  srv(name: string): Promise<{ name: string; port: number; priority: number }[]>;
  /** A zone's name servers. */
  ns(name: string): Promise<string[]>;
  /** The name a CNAME record points at. */
  cname(name: string): Promise<string[]>;
  /** mailauth's resolver: Node's `resolve(name, rrtype)`. */
  raw(name: string, rrtype: string): Promise<unknown>;
  /** The same questions, asked of these servers (addresses) only: a zone's own, no cache between. */
  using(servers: string[]): DnsResolver;
}

/** Whether a DNS failure means the record doesn't exist (as opposed to a failure to ask). */
export function isMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === 'ENOTFOUND' || code === 'ENODATA' || code === 'NXDOMAIN';
}

/** Answers `[]` when the record doesn't exist; other failures (a timeout) still reject. */
export async function orNone<T>(lookup: Promise<T[]>): Promise<T[]> {
  try {
    return await lookup;
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** Without the trailing dot, in lower case: names compare like this. */
export const normalizeName = (name: string) => name.replace(/\.$/, '').toLowerCase();

/**
 * The system's resolver (recursive: its answers may come from caches), or one asking `servers`
 * only.
 */
export function createSystemDnsResolver(servers?: string[]): DnsResolver {
  const resolver = new Resolver({ timeout: 4000, tries: 2 });
  if (servers) resolver.setServers(servers);
  return {
    mx: (name) => resolver.resolveMx(name),
    txt: async (name) => (await resolver.resolveTxt(name)).map((parts) => parts.join('')),
    a: (name) => resolver.resolve4(name),
    aaaa: (name) => resolver.resolve6(name),
    reverse: (address) => resolver.reverse(address),
    srv: (name) => resolver.resolveSrv(name),
    ns: (name) => resolver.resolveNs(name),
    cname: (name) => resolver.resolveCname(name),
    raw: (name, rrtype) => resolver.resolve(name, rrtype as 'TXT'),
    using: (addresses) => createSystemDnsResolver(addresses),
  };
}

/** mailauth's resolver over ours. */
export function mailauthResolver(dns: DnsResolver) {
  return (name: string, rrtype: string) => dns.raw(name, rrtype) as Promise<string[][] | string[]>;
}
