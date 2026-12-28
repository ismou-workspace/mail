import type { DnsResolver, MxRecord } from '../../src/modules/dns/dns-resolver';
import { reverseName } from '../../src/modules/dns/mail-dns';

const missing = (name: string) =>
  Promise.reject(Object.assign(new Error(`queryTxt ENOTFOUND ${name}`), { code: 'ENOTFOUND' }));

const key = (name: string) => name.replace(/\.$/, '').toLowerCase();

const unreachable = (name: string) =>
  Promise.reject(Object.assign(new Error(`queryTxt ETIMEOUT ${name}`), { code: 'ETIMEOUT' }));

/** A server no one answers at. */
const silent: DnsResolver = {
  mx: unreachable,
  txt: unreachable,
  a: unreachable,
  aaaa: unreachable,
  reverse: unreachable,
  srv: unreachable,
  ns: unreachable,
  cname: unreachable,
  raw: unreachable,
  using: () => silent,
};

/**
 * The DNS of a test: records set by hand, every other name missing. What it answers is what a
 * recursive resolver would (its caches included); `server` sets what a name server answers.
 */
export function createFakeDns(): FakeDns {
  const txt = new Map<string, string[]>();
  const mx = new Map<string, MxRecord[]>();
  const a = new Map<string, string[]>();
  const aaaa = new Map<string, string[]>();
  const ptr = new Map<string, string[]>();
  const srv = new Map<string, { name: string; port: number; priority: number }[]>();
  const ns = new Map<string, string[]>();
  const cname = new Map<string, string[]>();
  const servers = new Map<string, FakeDns>();

  const answer = <T>(map: Map<string, T[]>, name: string): Promise<T[]> => {
    const found = map.get(key(name));
    return found && found.length > 0 ? Promise.resolve(found) : missing(name);
  };

  const resolver: DnsResolver = {
    mx: (name) => answer(mx, name),
    txt: (name) => answer(txt, name),
    a: (name) => answer(a, name),
    aaaa: (name) => answer(aaaa, name),
    reverse: (address) => answer(ptr, reverseName(address)),
    srv: (name) => answer(srv, name),
    ns: (name) => answer(ns, name),
    cname: (name) => answer(cname, name),
    raw: async (name, rrtype) => {
      switch (rrtype) {
        case 'TXT':
          return (await answer(txt, name)).map((value) => [value]);
        case 'MX':
          return answer(mx, name);
        case 'A':
          return answer(a, name);
        case 'AAAA':
          return answer(aaaa, name);
        case 'PTR':
          return answer(ptr, name);
        default:
          return missing(name);
      }
    },
    using: (addresses) => {
      const server = addresses.map((address) => servers.get(address)).find(Boolean);
      return server?.resolver ?? silent;
    },
  };

  return {
    resolver,
    setTxt: (name: string, ...values: string[]) => txt.set(key(name), values),
    setMx: (name: string, ...hosts: string[]) =>
      mx.set(
        key(name),
        hosts.map((exchange, index) => ({ exchange, priority: (index + 1) * 10 })),
      ),
    setA: (name: string, ...addresses: string[]) => a.set(key(name), addresses),
    setNs: (name: string, ...servers: string[]) => ns.set(key(name), servers),
    setPtr: (address: string, ...names: string[]) => ptr.set(reverseName(address), names),
    setCname: (name: string, target: string) => cname.set(key(name), [target]),
    /** The name server at `address`: what it answers, set as on this one. */
    server: (address: string) => {
      const existing = servers.get(address);
      if (existing) return existing;
      const created = createFakeDns();
      servers.set(address, created);
      return created;
    },
    delete: (name: string) => {
      txt.delete(key(name));
      mx.delete(key(name));
    },
  };
}

export interface FakeDns {
  resolver: DnsResolver;
  setTxt(name: string, ...values: string[]): void;
  setMx(name: string, ...hosts: string[]): void;
  setA(name: string, ...addresses: string[]): void;
  setNs(name: string, ...servers: string[]): void;
  setPtr(address: string, ...names: string[]): void;
  setCname(name: string, target: string): void;
  server(address: string): FakeDns;
  delete(name: string): void;
}
