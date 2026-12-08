import { randomUUID } from 'node:crypto';
import type { MailAuthentication } from '@ismou-workspace/mail-contracts';
import { MAIL_AUTH_RESULTS, MAIL_RECIPIENTS_MAX } from '@ismou-workspace/mail-contracts';
import type { Logger } from '@ismou-workspace/server-kit';
import ipaddr from 'ipaddr.js';
import { authenticate } from 'mailauth';
import { type DnsResolver, mailauthResolver } from '../dns/dns-resolver';
import { blocklistName, blocklistsListing, blocklistsOf } from '../dns/mail-dns';
import { prependHeaders } from '../emails/raw-headers';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import type { ServerSettingsService } from '../settings/server-settings.service';
import { clamdVirus, rspamdVerdict } from './content-filters';
import { type DeliveryService, hasRoomFor } from './delivery.service';

/** An SMTP refusal: its reply code and text. */
export interface Refusal {
  code: number;
  message: string;
}

export interface IncomingEmail {
  raw: Buffer;
  ip: string;
  helo: string;
  /** The envelope's sender (`MAIL FROM`), empty for bounces. */
  envelopeFrom: string;
  recipients: readonly MailboxRow[];
  /** The addresses it was sent to (the envelope's). */
  envelopeTo: readonly string[];
  secure: boolean;
}

type Authenticate = typeof authenticate;

const AUTH_RESULT = new Set<string>(MAIL_AUTH_RESULTS);
const resultOf = (value: string | undefined) =>
  (value && AUTH_RESULT.has(value) ? value : 'none') as MailAuthentication['spf'];

/** Whether an address is the server's own network (a test, a container's gateway). */
function isPrivate(ip: string): boolean {
  try {
    const range = ipaddr.process(ip).range();
    return range !== 'unicast';
  } catch {
    return true;
  }
}

export interface InboundServiceOptions {
  settings: ServerSettingsService;
  mailboxes: MailboxService;
  delivery: DeliveryService;
  dns: DnsResolver;
  logger?: Logger;
  fetch?: typeof globalThis.fetch;
  authenticate?: Authenticate;
  now?: () => Date;
}

/**
 * What the mail server does with what other servers send: refuses senders on blocklists,
 * addresses it doesn't have, and emails whose domain says to reject them (DMARC), viruses
 * and what the spam filter rejects; files the rest in the inbox, or the spam.
 */
export function createInboundService({
  settings,
  mailboxes,
  delivery,
  dns,
  logger,
  fetch,
  authenticate: authenticateEmail = authenticate,
  now = () => new Date(),
}: InboundServiceOptions) {
  return {
    /** Refuses a connecting address a blocklist lists. */
    async checkConnection(ip: string): Promise<Refusal | null> {
      if (isPrivate(ip)) return null;
      const address = ipaddr.process(ip);
      if (address.kind() !== 'ipv4') return null;
      const listed = await blocklistsListing(dns, address.toString(), blocklistsOf(settings.get()));
      if (listed.length === 0) return null;
      return {
        code: 554,
        message: `5.7.1 ${ip} is listed on ${listed.map(blocklistName).join(', ')}.`,
      };
    },

    /** The mailbox of a recipient, or why it is refused. */
    recipient(address: string, count: number, size: number): MailboxRow | Refusal {
      if (count >= MAIL_RECIPIENTS_MAX) return { code: 452, message: '4.5.3 Too many recipients.' };
      if (!mailboxes.receivesFor(domainOf(address))) {
        return { code: 550, message: '5.7.1 This server does not relay mail.' };
      }
      const mailbox = mailboxes.recipient(address);
      if (!mailbox) return { code: 550, message: '5.1.1 No such mailbox here.' };
      if (!hasRoomFor(mailbox, size)) return { code: 452, message: '4.2.2 The mailbox is full.' };
      return mailbox;
    },

    /** Checks, filters and files an email; a refusal otherwise. */
    async receive(email: IncomingEmail): Promise<Refusal | null> {
      const current = settings.get();
      const hostname = settings.hostname();
      const result = await authenticateEmail(email.raw, {
        ip: email.ip,
        helo: email.helo,
        sender: email.envelopeFrom,
        mta: hostname,
        resolver: mailauthResolver(dns),
        trustReceived: false,
      });
      const dmarc = result.dmarc || null;
      const dmarcResult = dmarc?.status.result;
      if (dmarcResult === 'fail' && dmarc?.policy === 'reject') {
        return {
          code: 550,
          message: "5.7.1 The sender's domain asks to reject this email (DMARC).",
        };
      }
      const dkimPasses = result.dkim.results.some((entry) => entry.status.result === 'pass');
      const authentication: MailAuthentication = {
        spf: resultOf(result.spf ? result.spf.status.result : undefined),
        dkim: dkimPasses ? 'pass' : resultOf(result.dkim.results[0]?.status.result),
        dmarc: resultOf(dmarcResult),
      };
      if (current.clamdAddress) {
        const virus = await clamdVirus(current.clamdAddress, email.raw);
        if (virus) return { code: 554, message: `5.7.1 The email carries a virus (${virus}).` };
      }
      let spam =
        (dmarcResult === 'fail' && dmarc?.policy === 'quarantine') ||
        (authentication.spf === 'fail' && !dkimPasses);
      if (current.rspamdUrl) {
        const verdict = await rspamdVerdict(
          current.rspamdUrl,
          email.raw,
          {
            ip: email.ip,
            helo: email.helo,
            from: email.envelopeFrom,
            recipients: email.envelopeTo,
            hostname,
          },
          fetch,
        );
        if (verdict === 'reject') return { code: 550, message: '5.7.1 The email looks like spam.' };
        spam ||= verdict === 'spam';
      }
      // Every copy needs room: a full mailbox refuses for itself (the others still get it).
      const room = email.recipients.filter((mailbox) => hasRoomFor(mailbox, email.raw.length));
      if (room.length === 0) return { code: 452, message: '4.2.2 The mailbox is full.' };
      const at = now();
      const received = `Received: from ${email.helo} ([${email.ip}])\r\n\tby ${hostname} with ESMTP${email.secure ? 'S' : ''} id ${randomUUID()};\r\n\t${at.toUTCString().replace('GMT', '+0000')}\r\n`;
      const raw = prependHeaders(email.raw, `${result.headers}${received}`);
      try {
        await delivery.deliver({ raw, mailboxes: room, spam, authentication, receivedAt: at });
      } catch (error) {
        logger?.error({ err: error }, 'Could not file an incoming email');
        return { code: 451, message: '4.3.0 The email could not be stored: try again later.' };
      }
      return null;
    },
  };
}

export type InboundService = ReturnType<typeof createInboundService>;
