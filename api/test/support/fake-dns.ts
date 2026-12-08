import type { DnsResolver, MxRecord } from '../../src/modules/dns/dns-resolver';
import { reverseName } from '../../src/modules/dns/mail-dns';

const missing = (name: string) =>
  Promise.reject(Object.assign(new Error(`queryTxt ENOTFOUND ${name}`), { code: 'ENOTFOUND' }));

const key = (name: string) => name.replace(/\.$/, '').toLowerCase();

/** The DNS of a test: records set by hand, every other name missing. */
export function createFakeDns() {
  const txt = new Map<string, string[]>();
  const mx = new Map<string, MxRecord[]>();
  const a = new Map<string, string[]>();
  const aaaa = new Map<string, string[]>();
  const ptr = new Map<string, string[]>();
  const srv = new Map<string, { name: string; port: number; priority: number }[]>();
  const ns = new Map<string, string[]>();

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
    delete: (name: string) => {
      txt.delete(key(name));
      mx.delete(key(name));
    },
  };
}

export type FakeDns = ReturnType<typeof createFakeDns>;
