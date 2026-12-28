import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPublicAddress } from '@ismou-workspace/server-kit';
import { type ImapConnector, imapFailure } from '../imap/imap-pool';
import { SmtpError, type SmtpTarget, type smtpCheck, type smtpSend } from '../outbound/smtp-client';

/*
 * People type the servers of the mailboxes they link: connecting to them must not be a way into
 * the server's own network, except to the hosts an administrator allowed.
 */

export type LookupHost = (host: string) => Promise<{ address: string }[]>;

/** A host's address to connect to: what was checked is what is reached. */
export type ResolveLinkedHost = (host: string) => Promise<string>;

export function createLinkedHostResolver({
  allowedHosts,
  lookup = (host) => dnsLookup(host, { all: true }),
}: {
  /** Read at each call. */
  allowedHosts: () => readonly string[];
  lookup?: LookupHost;
}): ResolveLinkedHost {
  return async (host) => {
    const addresses = await lookup(host);
    const allowed = allowedHosts().includes(host.toLowerCase().replace(/\.$/, ''));
    const found = addresses.find(({ address }) => allowed || isPublicAddress(address));
    if (!found) {
      throw Object.assign(new Error("This server's address is not public."), { code: 'EACCES' });
    }
    return found.address;
  };
}

/** The name TLS checks, once connecting to its address. */
const servernameOf = (host: string) => (isIP(host) ? undefined : host);

export function guardImap(connect: ImapConnector, resolve: ResolveLinkedHost): ImapConnector {
  return async (account) => {
    const { host } = account.endpoint;
    const address = await resolve(host);
    const servername = servernameOf(host);
    return connect({
      ...account,
      endpoint: { ...account.endpoint, host: address },
      ...(servername && { servername }),
    });
  };
}

async function smtpTarget(target: SmtpTarget, resolve: ResolveLinkedHost): Promise<SmtpTarget> {
  const servername = servernameOf(target.host);
  return { ...target, host: await resolve(target.host), ...(servername && { servername }) };
}

export function guardSmtpCheck(
  check: typeof smtpCheck,
  resolve: ResolveLinkedHost,
): typeof smtpCheck {
  return async (target) => {
    let checked: SmtpTarget;
    try {
      checked = await smtpTarget(target, resolve);
    } catch (error) {
      return imapFailure(error);
    }
    return check(checked);
  };
}

export function guardSmtpSend(send: typeof smtpSend, resolve: ResolveLinkedHost): typeof smtpSend {
  return async (target, envelope, raw) => {
    const checked = await smtpTarget(target, resolve).catch((error: unknown) => {
      throw new SmtpError(imapFailure(error), false);
    });
    return send(checked, envelope, raw);
  };
}
