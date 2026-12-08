import type { MailDnsRecord, MailDomain } from '@ismou-workspace/mail-contracts/api';
import { describe, expect, it } from 'vitest';
import { relativeName, zoneFile } from '../src/features/domains/dns-zone';
import { domainNameOf } from '../src/features/domains/new-domain-dialog';

const record = (draft: Partial<MailDnsRecord>): MailDnsRecord => ({
  kind: 'spf',
  required: true,
  type: 'TXT',
  name: 'example.org',
  value: '',
  priority: null,
  status: 'error',
  found: [],
  message: null,
  ...draft,
});

describe('domain setup', () => {
  it('names records within their zone, as DNS hosts ask', () => {
    expect(relativeName('example.org', 'example.org')).toBe('@');
    expect(relativeName('_dmarc.mail.example.org', 'example.org')).toBe('_dmarc.mail');
    expect(relativeName('other.net', 'example.org')).toBe('other.net');
  });

  it('writes the records to publish as a zone file', () => {
    const key = 'A'.repeat(300);
    const records = [
      record({ kind: 'mx', type: 'MX', value: 'mail.host.net', priority: 10 }),
      record({ kind: 'dkim', name: 's1._domainkey.example.org', value: `v=DKIM1; p=${key}` }),
      record({ kind: 'reverse-dns', type: 'PTR', name: '1.0.0.10.in-addr.arpa', value: 'x' }),
    ];
    const zone = zoneFile({ name: 'example.org' } as MailDomain, records);
    expect(zone).toContain('example.org.\t3600\tIN\tMX\t10 mail.host.net.');
    // A TXT longer than 255 characters goes in several strings.
    expect(zone).toMatch(/s1\._domainkey\.example\.org\.\t3600\tIN\tTXT\t"v=DKIM1; p=A+" "A+"/);
    expect(zone).not.toContain('in-addr.arpa');
  });

  it('takes a domain however it is pasted', () => {
    expect(domainNameOf(' https://Example.org/contact?x ')).toBe('example.org');
    expect(domainNameOf('ada@mail.example.org')).toBe('mail.example.org');
    expect(domainNameOf('example.org.')).toBe('example.org');
  });
});
