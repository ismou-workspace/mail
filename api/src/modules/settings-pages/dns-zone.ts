import type { MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import type { MailDomain } from '../domains/domain.types';

/** The records the domain's owner publishes; the others are the server's (reverse DNS, lists). */
const SERVER_KINDS: readonly MailDnsRecord['kind'][] = ['reverse-dns', 'blocklist'];

export const isServerRecord = (record: MailDnsRecord) => SERVER_KINDS.includes(record.kind);

/** A record's name within its zone, as most DNS hosts ask for it: `@` for the zone itself. */
export function relativeName(name: string, zone: string): string {
  if (name === zone) return '@';
  return name.endsWith(`.${zone}`) ? name.slice(0, -(zone.length + 1)) : name;
}

/** A TXT value as a zone file writes it: quoted, in strings of at most 255 characters. */
function quoted(value: string): string {
  const parts = value.match(/.{1,255}/g) ?? [''];
  return parts.map((part) => `"${part.replace(/(["\\])/g, '\\$1')}"`).join(' ');
}

/** The records to publish, as a zone file (BIND) many DNS hosts import. */
export function zoneFile(domain: MailDomain, records: readonly MailDnsRecord[]): string {
  const lines = records
    .filter((record) => record.value && !isServerRecord(record))
    .map((record) => {
      const name = `${record.name}.`;
      if (record.type === 'MX') {
        return `${name}\t3600\tIN\tMX\t${record.priority ?? 10} ${record.value}.`;
      }
      if (record.type === 'TXT') return `${name}\t3600\tIN\tTXT\t${quoted(record.value)}`;
      return `${name}\t3600\tIN\t${record.type}\t${record.value}`;
    });
  return [`; ${domain.name}: its mail records`, ...lines].join('\n');
}
