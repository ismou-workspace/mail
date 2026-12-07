import type { MailAddress } from '@ismou-workspace/mail-contracts';

/** An address as people type it: `ada@example.org`. */
const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** The recipients typed in a field, and the parts that aren't an address. */
export interface ParsedRecipients {
  addresses: MailAddress[];
  invalid: string[];
}

/** Splits at commas, semicolons and line breaks, but not inside quotes or angle brackets. */
function split(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  let bracketed = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === '<' && !quoted) bracketed = true;
    else if (char === '>' && !quoted) bracketed = false;
    if (!quoted && !bracketed && (char === ',' || char === ';' || char === '\n')) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** One recipient: `Ada Lovelace <ada@example.org>`, `"Lovelace, Ada" <ada@…>` or the address. */
function parseOne(part: string): MailAddress | null {
  const named = /^(.*)<([^<>]+)>$/.exec(part);
  const address = (named?.[2] ?? part).trim();
  if (!ADDRESS.test(address)) return null;
  const name =
    named?.[1]
      ?.trim()
      .replace(/^"(.*)"$/, '$1')
      .trim() || null;
  return { address, name };
}

/** Reads a field of recipients, keeping each address once. */
export function parseRecipients(text: string): ParsedRecipients {
  const addresses: MailAddress[] = [];
  const invalid: string[] = [];
  for (const part of split(text)) {
    const recipient = parseOne(part);
    if (!recipient) invalid.push(part);
    else if (!addresses.some((known) => sameAddress(known.address, recipient.address))) {
      addresses.push(recipient);
    }
  }
  return { addresses, invalid };
}

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** One recipient as a field shows it. */
export function formatRecipient({ address, name }: MailAddress): string {
  if (!name) return address;
  return /[",;<>]/.test(name)
    ? `"${name.replaceAll('"', '')}" <${address}>`
    : `${name} <${address}>`;
}

/** Recipients as a field shows them, ready to add to. */
export function formatRecipients(recipients: readonly MailAddress[]): string {
  return recipients.map(formatRecipient).join(', ');
}

/** Who a person is, in a list or a header: their name, else their address. */
export function displayName(recipient: MailAddress | null | undefined): string {
  return recipient?.name || recipient?.address || '';
}
