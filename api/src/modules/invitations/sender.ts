import { authenticate } from 'mailauth';
import { type DnsResolver, mailauthResolver } from '../dns/dns-resolver';
import { parseRaw } from '../emails/email-parsing';

/*
 * Whether an email's `From` can be believed, which is what an invitation in it is trusted on.
 * Never read from an `Authentication-Results` header: anyone can write one.
 */

type Authentication = Awaited<ReturnType<typeof authenticate>>;

/** A signature of the `From` domain over the whole body (an `l=` tag leaves the end open). */
const signed = ({ dkim }: Authentication) =>
  dkim.results.some(
    ({ status }) => status.result === 'pass' && status.aligned && !status.underSized,
  );

/** What the server found on receiving: DMARC, or an aligned signature. */
export const provesSender = (result: Authentication) =>
  signed(result) ||
  (Boolean(result.dmarc) &&
    result.dmarc !== false &&
    result.dmarc?.status.result === 'pass' &&
    !result.dkim.results.some(({ status }) => status.underSized));

/**
 * For what another server received (a linked mailbox's): only its signatures can be checked
 * again, the connection that brought it being gone.
 */
export function createSenderCheck({ dns, hostname }: { dns: DnsResolver; hostname: () => string }) {
  return async (raw: Buffer): Promise<boolean> => {
    const result = await authenticate(raw, {
      ip: '127.0.0.1',
      helo: 'localhost',
      sender: '',
      mta: hostname(),
      resolver: mailauthResolver(dns),
      trustReceived: false,
    });
    return signed(result);
  };
}

/** Two `From` headers, or two authors, name no one to believe. */
export async function oneAuthor(raw: Buffer): Promise<boolean> {
  const parsed = await parseRaw(raw);
  const headers = parsed.headerLines.filter(({ key }) => key === 'from');
  return headers.length === 1 && parsed.from?.value.length === 1;
}
