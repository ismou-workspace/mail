import type { MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import { describe, expect, it } from 'vitest';
import type { MailDomain } from '../../src/modules/domains/domain.types';
import { relativeName, zoneFile } from '../../src/modules/settings-pages/dns-zone';

const record = (change: Partial<MailDnsRecord>): MailDnsRecord => ({
  kind: 'spf',
  required: true,
  type: 'TXT',
  name: 'example.org',
  value: 'v=spf1 mx -all',
  priority: null,
  status: 'ok',
  found: [],
  message: null,
  ...change,
});

describe('the zone file of a domain', () => {
  it('names records within the zone', () => {
    expect(relativeName('example.org', 'example.org')).toBe('@');
    expect(relativeName('_dmarc.mail.example.org', 'example.org')).toBe('_dmarc.mail');
  });

  it('quotes long values in pieces, and leaves out the server’s records', () => {
    const zone = zoneFile({ name: 'example.org' } as MailDomain, [
      record({ kind: 'dkim', value: `${'a'.repeat(255)}"b` }),
      record({ kind: 'reverse-dns', type: 'PTR', value: 'mail.example.org' }),
    ]);

    expect(zone).toContain(`"${'a'.repeat(255)}" "\\"b"`);
    expect(zone).not.toContain('PTR');
  });
});
