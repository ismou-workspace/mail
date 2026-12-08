import { connect } from 'node:net';
import type { MailServerChecks } from '@ismou-workspace/mail-contracts/api';
import { type DnsResolver, normalizeName, orNone } from '../dns/dns-resolver';
import {
  blocklistName,
  blocklistsListing,
  blocklistsOf,
  checkReverseDns,
  sendingAddresses,
} from '../dns/mail-dns';
import { proxyOf } from '../dns/proxies';
import type { smtpCheck } from '../outbound/smtp-client';
import type { ServerSettings } from './server-settings.service';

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
  const own = settings.hostnameSet ? hostname : `${hostname} (the app's own address)`;
  if (!hostname) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message:
        "The app's address is a local one: give the server a name pointing at it, such as mail.example.com.",
    });
  } else if (proxy) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message: `${own} goes through ${proxy}'s proxy, which carries no mail: add a DNS-only record (mail.example.com) pointing at this server, and give the server that name.`,
    });
  } else if (addresses.ipv4.length === 0 && addresses.ipv6.length === 0) {
    checks.push({
      id: 'hostname',
      status: 'error',
      message: `${own} has no A record: point it at this server.`,
    });
  } else {
    checks.push({
      id: 'hostname',
      status: addresses.ipv4.length > 0 ? 'ok' : 'warning',
      message:
        addresses.ipv4.length > 0
          ? `${own} is ${[...addresses.ipv4, ...addresses.ipv6].join(', ')}.`
          : `${hostname} has an IPv6 address only: many servers send over IPv4.`,
    });
  }

  if (relay) {
    checks.push({
      id: 'reverse-dns',
      status: 'skipped',
      message: 'Mail leaves through the relay.',
    });
  } else if (!hostname || senders.length === 0) {
    checks.push({
      id: 'reverse-dns',
      status: 'skipped',
      message: 'The host name must resolve first.',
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
            message: `Ask your host to set the reverse DNS of ${failures.join(', ')} to ${hostname}: Gmail refuses mail without it.`,
          }
        : {
            id: 'reverse-dns',
            status: warning ? 'warning' : 'ok',
            message: warning
              ? `It resolves back, but names another host than ${hostname}.`
              : `It names ${hostname}.`,
          },
    );
  }

  if (relay) {
    checks.push({
      id: 'outbound-port',
      status: 'skipped',
      message: 'Mail leaves through the relay.',
    });
    const relaySettings = settings.relay;
    const failure = relaySettings
      ? await checkSmtp({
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
        })
      : 'No relay is set.';
    checks.push(
      failure === null
        ? { id: 'relay', status: 'ok', message: `${relaySettings?.host} takes the login.` }
        : { id: 'relay', status: 'error', message: failure },
    );
  } else {
    const [probe] = (await orNone(dns.mx(PORT_25_PROBE_DOMAIN)).catch(() => [])).sort(
      (left, right) => left.priority - right.priority,
    );
    const open = probe ? await connectTo(normalizeName(probe.exchange), 25) : false;
    checks.push(
      open
        ? { id: 'outbound-port', status: 'ok', message: 'Port 25 out is open.' }
        : {
            id: 'outbound-port',
            status: 'error',
            message:
              'Port 25 out is closed (many hosts block it): ask your host to open it, or send through a relay.',
          },
    );
    checks.push({ id: 'relay', status: 'skipped', message: 'Mail goes straight to each server.' });
  }

  checks.push(await checkReceiving(settings, listener, addresses.ipv4, proxy, greetingOf));

  const blocklists = blocklistsOf(settings);
  if (relay || addresses.ipv4.length === 0 || blocklists.length === 0) {
    checks.push({
      id: 'blocklists',
      status: 'skipped',
      message: relay ? 'Mail leaves through the relay.' : 'Nothing to check.',
    });
  } else {
    const listed: string[] = [];
    for (const address of addresses.ipv4) {
      for (const blocklist of await blocklistsListing(dns, address, blocklists))
        listed.push(`${address} on ${blocklistName(blocklist)}`);
    }
    checks.push(
      listed.length === 0
        ? { id: 'blocklists', status: 'ok', message: 'On no blocklist.' }
        : {
            id: 'blocklists',
            status: 'error',
            message: `Listed: ${listed.join(', ')}. Ask each list to remove it.`,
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
      message: listener.error ?? 'The server does not listen.',
    };
  }
  const mapping = `port 25 of the host must lead to port ${settings.smtpPort}, where the server listens (Docker: ports "25:${settings.smtpPort}" on the container running it)`;
  const [address] = ipv4;
  if (!settings.hostname || !address || proxy) {
    return { id: 'listener', status: 'ok', message: `Listening: ${mapping}.` };
  }
  const greeting = await greetingOf(address, 25);
  if (greeting === null) {
    return {
      id: 'listener',
      status: 'error',
      message: `Nothing answers on port 25 of ${settings.hostname} (${address}): ${mapping}, and the firewall must let it in. Some home connections block it.`,
    };
  }
  if (!greeting.includes(SMTP_BANNER)) {
    return {
      id: 'listener',
      status: 'error',
      message: `Another server answers on port 25 of ${settings.hostname} (${address}): "${greeting}". Stop it, or lead port 25 to port ${settings.smtpPort}.`,
    };
  }
  return {
    id: 'listener',
    status: 'ok',
    message: `Port 25 of ${settings.hostname} reaches the server: mail comes in.`,
  };
}
