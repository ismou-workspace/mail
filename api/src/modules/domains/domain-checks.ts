import type { MailCheckStatus, MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import { spf } from 'mailauth';
import { getPolicy } from 'mailauth/lib/mta-sts';
import { getDomain } from 'tldts';
import {
  type DnsResolver,
  isMissing,
  mailauthResolver,
  normalizeName,
  orNone,
} from '../dns/dns-resolver';
import {
  blocklistName,
  blocklistsListing,
  blocklistsOf,
  checkReverseDns,
  reverseName,
  sendingAddresses,
} from '../dns/mail-dns';
import type { ServerSettings } from '../settings/server-settings.service';

/** What a domain's checks need of it. */
export interface CheckedDomain {
  name: string;
  dkimSelector: string;
  dkimPublicKey: string;
  nextDkim: { selector: string; publicKey: string } | null;
}

export const dkimRecordValue = (publicKey: string) => `v=DKIM1; k=rsa; p=${publicKey}`;

type RecordDraft = Omit<MailDnsRecord, 'status' | 'found' | 'message'>;

function record(
  draft: RecordDraft,
  status: MailCheckStatus,
  found: string[],
  message: string | null,
): MailDnsRecord {
  return { ...draft, status, found, message };
}

/** A lookup's answers, or why the DNS gave none (a failure to answer, not a missing record). */
async function lookup<T>(query: Promise<T[]>): Promise<{ answers: T[]; failure: string | null }> {
  try {
    return { answers: await query, failure: null };
  } catch (error) {
    if (isMissing(error)) return { answers: [], failure: null };
    return { answers: [], failure: `The DNS did not answer (${(error as Error).message}).` };
  }
}

const squeeze = (value: string) => value.replace(/\s+/g, '');

async function checkMx(dns: DnsResolver, domain: string, hostname: string | null) {
  const draft: RecordDraft = {
    kind: 'mx',
    required: true,
    type: 'MX',
    name: domain,
    value: hostname ?? '',
    priority: 10,
  };
  if (!hostname) {
    return record(draft, 'error', [], "Set the mail server's host name first.");
  }
  const { answers, failure } = await lookup(dns.mx(domain));
  const found = answers.map((mx) => `${mx.priority} ${normalizeName(mx.exchange)}`);
  if (failure) return record(draft, 'error', found, failure);
  const ours = answers.filter((mx) => normalizeName(mx.exchange) === hostname);
  if (ours.length === 0) {
    return record(draft, 'error', found, `No MX record names ${hostname}.`);
  }
  const others = answers.filter((mx) => normalizeName(mx.exchange) !== hostname);
  if (others.length > 0) {
    return record(
      draft,
      'warning',
      found,
      'Other servers receive this domain too: mail they take never reaches the mailboxes here.',
    );
  }
  return record(draft, 'ok', found, null);
}

async function checkSpf(
  dns: DnsResolver,
  domain: string,
  settings: ServerSettings,
  addresses: { ipv4: string[]; ipv6: string[] },
) {
  const relay = settings.outbound === 'relay' ? settings.relay : null;
  const draft: RecordDraft = {
    kind: 'spf',
    required: true,
    type: 'TXT',
    name: domain,
    value: relay ? `v=spf1 mx a:${relay.host} -all` : 'v=spf1 mx -all',
    priority: null,
  };
  const { answers, failure } = await lookup(dns.txt(domain));
  const found = answers.filter((value) => /^v=spf1(\s|$)/i.test(value.trim()));
  if (failure) return record(draft, 'error', found, failure);
  if (found.length === 0) return record(draft, 'error', found, 'No SPF record.');
  if (found.length > 1) {
    return record(draft, 'error', found, 'Several SPF records: merge them into one.');
  }
  if (/[+?]all\b/i.test(found[0] ?? '')) {
    return record(draft, 'error', found, 'The record lets any server send for the domain.');
  }
  if (relay) {
    return record(
      draft,
      'ok',
      found,
      'Mail leaves through the relay: make sure the record allows it (its SPF include, if it gives one, rather than a:).',
    );
  }
  const senders = [...addresses.ipv4, ...addresses.ipv6];
  if (senders.length === 0) {
    return record(draft, 'error', found, "The server's host name has no address to check.");
  }
  const refused: string[] = [];
  for (const ip of senders) {
    const result = await spf({
      ip,
      sender: `postmaster@${domain}`,
      helo: settings.hostname ?? undefined,
      mta: settings.hostname ?? undefined,
      resolver: mailauthResolver(dns),
    });
    if (result.status.result !== 'pass') refused.push(`${ip} (${result.status.result})`);
  }
  return refused.length === 0
    ? record(draft, 'ok', found, null)
    : record(draft, 'error', found, `It does not allow ${refused.join(', ')}.`);
}

async function checkDkim(
  dns: DnsResolver,
  domain: string,
  selector: string,
  publicKey: string,
  required: boolean,
) {
  const draft: RecordDraft = {
    kind: 'dkim',
    required,
    type: 'TXT',
    name: `${selector}._domainkey.${domain}`,
    value: dkimRecordValue(publicKey),
    priority: null,
  };
  const { answers, failure } = await lookup(dns.txt(draft.name));
  if (failure) return record(draft, 'error', answers, failure);
  if (answers.length === 0) {
    return record(
      draft,
      required ? 'error' : 'warning',
      answers,
      required ? 'No DKIM key published.' : 'Publish it: the new key signs once it is found.',
    );
  }
  const matches = answers.some((value) => squeeze(value).includes(`p=${publicKey}`));
  return matches
    ? record(draft, 'ok', answers, null)
    : record(draft, 'error', answers, 'The key published is not the one to publish.');
}

async function checkDmarc(dns: DnsResolver, domain: string) {
  const draft: RecordDraft = {
    kind: 'dmarc',
    required: true,
    type: 'TXT',
    name: `_dmarc.${domain}`,
    value: 'v=DMARC1; p=quarantine; adkim=s; aspf=s',
    priority: null,
  };
  const policyOf = async (name: string) => {
    const result = await lookup(dns.txt(name));
    return {
      ...result,
      answers: result.answers.filter((value) => /^v=DMARC1\s*(;|$)/i.test(value.trim())),
    };
  };
  let { answers, failure } = await policyOf(draft.name);
  let inherited = false;
  const organization = getDomain(domain);
  if (!failure && answers.length === 0 && organization && organization !== domain) {
    ({ answers, failure } = await policyOf(`_dmarc.${organization}`));
    inherited = answers.length > 0;
  }
  if (failure) return record(draft, 'error', answers, failure);
  if (answers.length === 0) return record(draft, 'error', answers, 'No DMARC policy.');
  if (answers.length > 1) {
    return record(draft, 'error', answers, 'Several DMARC records: keep one.');
  }
  const value = answers[0] ?? '';
  const tag = (name: string) =>
    new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*([a-z]+)`, 'i').exec(value)?.[1]?.toLowerCase();
  const policy = (inherited ? (tag('sp') ?? tag('p')) : tag('p')) ?? null;
  if (!policy) return record(draft, 'error', answers, 'The record gives no policy (p=).');
  const from = inherited ? `Inherited from ${organization}. ` : '';
  if (policy === 'none') {
    return record(
      draft,
      'warning',
      answers,
      `${from}p=none only watches: quarantine or reject keeps others from sending as the domain.`,
    );
  }
  return record(draft, 'ok', answers, from ? from.trim() : null);
}

async function checkReverse(
  dns: DnsResolver,
  settings: ServerSettings,
  addresses: { ipv4: string[]; ipv6: string[] },
): Promise<MailDnsRecord[]> {
  const hostname = settings.hostname ?? '';
  const senders = [...addresses.ipv4, ...addresses.ipv6];
  if (settings.outbound === 'relay') {
    return [
      record(
        {
          kind: 'reverse-dns',
          required: true,
          type: 'PTR',
          name: '',
          value: hostname,
          priority: null,
        },
        'skipped',
        [],
        'Mail leaves through the relay: its reverse DNS is its own.',
      ),
    ];
  }
  if (senders.length === 0) {
    return [
      record(
        {
          kind: 'reverse-dns',
          required: true,
          type: 'PTR',
          name: '',
          value: hostname,
          priority: null,
        },
        'error',
        [],
        "The server's host name has no address: its reverse DNS can't be checked.",
      ),
    ];
  }
  return Promise.all(
    senders.map(async (address) => {
      const draft: RecordDraft = {
        kind: 'reverse-dns',
        required: true,
        type: 'PTR',
        name: reverseName(address),
        value: hostname,
        priority: null,
      };
      try {
        const check = await checkReverseDns(dns, address, hostname);
        const message =
          check.status === 'ok'
            ? null
            : check.status === 'warning'
              ? `It names another host: ask whoever gives ${address} (the host) to set it to ${hostname}.`
              : `Ask whoever gives ${address} (the host) to set its reverse DNS to ${hostname}.`;
        return record(draft, check.status, check.names, message);
      } catch (error) {
        return record(draft, 'error', [], `The DNS did not answer (${(error as Error).message}).`);
      }
    }),
  );
}

async function checkBlocklists(
  dns: DnsResolver,
  settings: ServerSettings,
  addresses: { ipv4: string[] },
): Promise<MailDnsRecord> {
  const draft: RecordDraft = {
    kind: 'blocklist',
    required: false,
    type: 'A',
    name: addresses.ipv4.join(', '),
    value: '',
    priority: null,
  };
  const blocklists = blocklistsOf(settings);
  if (settings.outbound === 'relay' || addresses.ipv4.length === 0 || blocklists.length === 0) {
    return record(draft, 'skipped', [], null);
  }
  const listed: string[] = [];
  for (const address of addresses.ipv4) {
    for (const blocklist of await blocklistsListing(dns, address, blocklists)) {
      listed.push(`${address} on ${blocklistName(blocklist)}`);
    }
  }
  return listed.length === 0
    ? record(draft, 'ok', [], null)
    : record(
        draft,
        'error',
        listed,
        'Listed addresses see their mail refused: ask each list to remove them.',
      );
}

async function checkMtaSts(dns: DnsResolver, domain: string, hostname: string | null) {
  const draft: RecordDraft = {
    kind: 'mta-sts',
    required: false,
    type: 'TXT',
    name: `_mta-sts.${domain}`,
    value: `v=STSv1; id=${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
    priority: null,
  };
  const { answers } = await lookup(dns.txt(draft.name));
  const found = answers.filter((value) => /^v=STSv1/i.test(value.trim()));
  if (found.length === 0) {
    return record(
      draft,
      'warning',
      found,
      `Optional: senders then always encrypt. It also needs https://mta-sts.${domain}/.well-known/mta-sts.txt ("version: STSv1", "mode: enforce", "mx: ${hostname ?? 'your host'}", "max_age: 604800").`,
    );
  }
  try {
    const result = await getPolicy(domain, null, {
      resolver: mailauthResolver(dns),
      timeout: 10_000,
    });
    if (result.status === 'errored' || result.status === 'not_found') {
      return record(
        draft,
        'error',
        found,
        `Its policy file can't be read at https://mta-sts.${domain}/.well-known/mta-sts.txt.`,
      );
    }
    const mx = result.policy.mx ?? [];
    const coversHost =
      hostname !== null &&
      mx.some((pattern) =>
        pattern.startsWith('*.')
          ? hostname.endsWith(pattern.slice(1)) &&
            hostname.split('.').length === pattern.split('.').length
          : normalizeName(pattern) === hostname,
      );
    return coversHost
      ? record(draft, 'ok', found, `Mode ${result.policy.mode}.`)
      : record(
          draft,
          'error',
          found,
          `The policy's mx lines don't name ${hostname ?? 'the host'}.`,
        );
  } catch (error) {
    return record(draft, 'error', found, (error as Error).message);
  }
}

async function checkTlsRpt(dns: DnsResolver, domain: string) {
  const draft: RecordDraft = {
    kind: 'tls-rpt',
    required: false,
    type: 'TXT',
    name: `_smtp._tls.${domain}`,
    value: `v=TLSRPTv1; rua=mailto:postmaster@${domain}`,
    priority: null,
  };
  const found = (await orNone(dns.txt(draft.name)).catch(() => [])).filter((value) =>
    /^v=TLSRPTv1/i.test(value.trim()),
  );
  return found.length > 0
    ? record(draft, 'ok', found, null)
    : record(draft, 'warning', found, 'Optional: senders then report their failures to encrypt.');
}

/**
 * Every record a domain's mail needs (MX, SPF, DKIM, DMARC, the senders' reverse DNS), as mail
 * providers check them (SPF evaluated for each sending address), and those that help (MTA-STS,
 * TLS-RPT, the blocklists).
 */
export async function checkDomainRecords(
  dns: DnsResolver,
  domain: CheckedDomain,
  settings: ServerSettings,
): Promise<MailDnsRecord[]> {
  const addresses = settings.hostname
    ? await sendingAddresses(dns, settings.hostname, settings.ipv4Only).catch(() => ({
        ipv4: [],
        ipv6: [],
      }))
    : { ipv4: [], ipv6: [] };
  const [mx, spfRecord, dkim, nextDkim, dmarc, reverse, blocklist, mtaSts, tlsRpt] =
    await Promise.all([
      checkMx(dns, domain.name, settings.hostname),
      checkSpf(dns, domain.name, settings, addresses),
      checkDkim(dns, domain.name, domain.dkimSelector, domain.dkimPublicKey, true),
      domain.nextDkim
        ? checkDkim(dns, domain.name, domain.nextDkim.selector, domain.nextDkim.publicKey, false)
        : Promise.resolve(null),
      checkDmarc(dns, domain.name),
      checkReverse(dns, settings, addresses),
      checkBlocklists(dns, settings, addresses),
      checkMtaSts(dns, domain.name, settings.hostname),
      checkTlsRpt(dns, domain.name),
    ]);
  return [
    mx,
    spfRecord,
    dkim,
    ...(nextDkim ? [nextDkim] : []),
    dmarc,
    ...reverse,
    blocklist,
    mtaSts,
    tlsRpt,
  ];
}

/** Whether every required record checks (warnings and skipped checks pass). */
export const requiredRecordsPass = (records: readonly MailDnsRecord[]) =>
  records.every((entry) => !entry.required || entry.status !== 'error');
