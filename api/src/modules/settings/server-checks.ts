import { connect } from 'node:net';
import type { MailCheckStatus } from '@ismou-workspace/mail-contracts/api';
import { type CheckMessage, checkMessage } from '../dns/check-message';
import { type DnsResolver, normalizeName, orNone } from '../dns/dns-resolver';
import { blocklistsListing, checkReverseDns, sendingAddresses } from '../dns/mail-dns';
import { proxyOf } from '../dns/proxies';
import type { smtpCheck } from '../outbound/smtp-client';
import type { ServerSettings } from './server-settings.service';

export interface MailServerChecks {
  addresses: { ipv4: string[]; ipv6: string[] };
  checks: {
    id:
      | 'hostname'
      /** Each sending address's reverse DNS names the host, which resolves back to it. */
      | 'reverse-dns'
      | 'outbound-port'
      | 'relay'
      | 'listener'
      | 'blocklists';
    status: MailCheckStatus;
    /** What was found, and what to do when it fails. */
    message: CheckMessage;
  }[];
  checkedAt: string;
}

type Check = MailServerChecks['checks'][number];

/** A server whose port 25 answers anyone (Gmail's): whether port 25 out is open here. */
const PORT_25_PROBE_DOMAIN = 'gmail.com';

/** Whether a TCP connection to `host:port` opens within `timeoutMs`. */
export function canConnect(host: string, port: number, timeoutMs = 7000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** What the server listening on its banner says: how it knows itself from another one. */
export const SMTP_BANNER = 'Ismou Mail';

/** The first line an SMTP server at `host:port` greets with, or `null` when none comes. */
export function smtpGreeting(host: string, port: number, timeoutMs = 7000): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let text = '';
    let settled = false;
    const done = (greeting: string | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(greeting);
    };
    socket.setTimeout(timeoutMs, () => done(null));
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString('latin1');
      if (text.includes('\n')) done(text.split(/\r?\n/)[0] ?? null);
    });
    socket.once('error', () => done(null));
    socket.once('end', () => done(text.trim() || null));
  });
}

export interface ServerCheckDependencies {
  dns: DnsResolver;
  listener: { listening: boolean; error: string | null };
  canConnect?: typeof canConnect;
  smtpGreeting?: typeof smtpGreeting;
  smtpCheck: typeof smtpCheck;
}

/**
 * What the server needs to send and receive mail, checked now: its name resolving, the reverse
 * DNS of its addresses, port 25 out (or the relay's login), its listener, the blocklists.
 */
export async function checkServer(
  settings: ServerSettings,
  {
    dns,
    listener,
    canConnect: connectTo = canConnect,
    smtpGreeting: greetingOf = smtpGreeting,
    smtpCheck: checkSmtp,
  }: ServerCheckDependencies,
): Promise<MailServerChecks> {
  const checks: Check[] = [];
  const hostname = settings.hostname;
  const addresses = hostname
    ? await sendingAddresses(dns, hostname, false).catch(() => ({ ipv4: [], ipv6: [] }))
    : { ipv4: [], ipv6: [] };
  const senders = settings.ipv4Only ? addresses.ipv4 : [...addresses.ipv4, ...addresses.ipv6];
  const relay = settings.outbound === 'relay';

  const proxy = addresses.ipv4.map(proxyOf).find((name) => name !== null) ?? null;
  if (!hostname) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message: checkMessage('local-address'),
    });
  } else if (proxy) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message: checkMessage('proxied', { host: hostname, proxy }),
    });
  } else if (addresses.ipv4.length === 0 && addresses.ipv6.length === 0) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message: checkMessage('no-a-record', { host: hostname }),
    });
  } else {
    checks.push({
      id: 'hostname',
      status: addresses.ipv4.length > 0 ? 'ok' : 'warning',
      message:
        addresses.ipv4.length > 0
          ? checkMessage('resolves', {
              host: hostname,
              addresses: [...addresses.ipv4, ...addresses.ipv6].join(', '),
            })
          : checkMessage('ipv6-only', { host: hostname }),
    });
  }

  if (relay) {
    checks.push({
      id: 'reverse-dns',
      status: 'skipped',
      message: checkMessage('through-relay'),
    });
  } else if (!hostname || senders.length === 0) {
    checks.push({
      id: 'reverse-dns',
      status: 'skipped',
      message: checkMessage('resolve-first'),
    });
  } else {
    const failures: string[] = [];
    let warning = false;
    for (const address of senders) {
      const result = await checkReverseDns(dns, address, hostname).catch(() => ({
        status: 'error' as const,
        names: [],
      }));
      if (result.status === 'error')
        failures.push(`${address} (${result.names.join(', ') || 'none'})`);
      if (result.status === 'warning') warning = true;
    }
    checks.push(
      failures.length > 0
        ? {
            id: 'reverse-dns',
            status: 'error',
            message: checkMessage('reverse-failing', {
              addresses: failures.join(', '),
              host: hostname,
            }),
          }
        : {
            id: 'reverse-dns',
            status: warning ? 'warning' : 'ok',
            message: checkMessage(warning ? 'reverse-another' : 'reverse-names', {
              host: hostname,
            }),
          },
    );
  }

  if (relay) {
    checks.push({
      id: 'outbound-port',
      status: 'skipped',
      message: checkMessage('through-relay'),
    });
    const relaySettings = settings.relay;
    if (!relaySettings) {
      checks.push({ id: 'relay', status: 'error', message: checkMessage('no-relay') });
    } else {
      const failure = await checkSmtp({
        host: relaySettings.host,
        port: relaySettings.port,
        security: relaySettings.security,
        name: hostname ?? 'localhost',
        auth:
          relaySettings.username && relaySettings.password
            ? { user: relaySettings.username, pass: relaySettings.password }
            : undefined,
        requireTls: relaySettings.security !== 'none',
        timeoutMs: 15_000,
      });
      checks.push(
        failure === null
          ? {
              id: 'relay',
              status: 'ok',
              message: checkMessage('relay-ok', { host: relaySettings.host }),
            }
          : { id: 'relay', status: 'error', message: checkMessage('text', { text: failure }) },
      );
    }
  } else {
    const [probe] = (await orNone(dns.mx(PORT_25_PROBE_DOMAIN)).catch(() => [])).sort(
      (left, right) => left.priority - right.priority,
    );
    const open = probe ? await connectTo(normalizeName(probe.exchange), 25) : false;
    checks.push(
      open
        ? { id: 'outbound-port', status: 'ok', message: checkMessage('port-open') }
        : {
            id: 'outbound-port',
            status: 'error',
            message: checkMessage('port-closed'),
          },
    );
    checks.push({ id: 'relay', status: 'skipped', message: checkMessage('direct') });
  }

  checks.push(await checkReceiving(settings, listener, addresses.ipv4, proxy, greetingOf));

  const blocklists = settings.blocklists;
  if (relay || addresses.ipv4.length === 0 || blocklists.length === 0) {
    checks.push({
      id: 'blocklists',
      status: 'skipped',
      message: checkMessage(relay ? 'through-relay' : 'nothing-to-check'),
    });
  } else {
    const listed: string[] = [];
    for (const address of addresses.ipv4) {
      for (const blocklist of await blocklistsListing(dns, address, blocklists))
        listed.push(`${address} on ${blocklist}`);
    }
    checks.push(
      listed.length === 0
        ? { id: 'blocklists', status: 'ok', message: checkMessage('unlisted') }
        : {
            id: 'blocklists',
            status: 'error',
            message: checkMessage('server-listed', { entries: listed.join(', ') }),
          },
    );
  }

  return { addresses, checks, checkedAt: new Date().toISOString() };
}

/**
 * Whether mail reaches the server: it listens, and port 25 of its name leads to it (asked as
 * any sender would, from here: its greeting names it, not another server).
 */
async function checkReceiving(
  settings: ServerSettings,
  listener: { listening: boolean; error: string | null },
  ipv4: string[],
  proxy: string | null,
  greetingOf: typeof smtpGreeting,
): Promise<Check> {
  if (!listener.listening) {
    return {
      id: 'listener',
      status: 'error',
      message: listener.error
        ? checkMessage('text', { text: listener.error })
        : checkMessage('not-listening'),
    };
  }
  const port = String(settings.smtpPort);
  const [address] = ipv4;
  if (!settings.hostname || !address || proxy) {
    return { id: 'listener', status: 'ok', message: checkMessage('listening', { port }) };
  }
  const host = settings.hostname;
  const greeting = await greetingOf(address, 25);
  if (greeting === null) {
    return {
      id: 'listener',
      status: 'error',
      message: checkMessage('port-25-silent', { host, address, port }),
    };
  }
  if (!greeting.includes(SMTP_BANNER)) {
    return {
      id: 'listener',
      status: 'error',
      message: checkMessage('port-25-other', { host, address, port, greeting }),
    };
  }
  return { id: 'listener', status: 'ok', message: checkMessage('port-25-ours', { host }) };
}
