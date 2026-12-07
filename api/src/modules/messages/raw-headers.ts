/** Where a message's header ends: the first empty line (its index, and the separator's length). */
function headerEnd(raw: Buffer): { index: number; length: number } {
  const crlf = raw.indexOf('\r\n\r\n');
  const lf = raw.indexOf('\n\n');
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) return { index: crlf, length: 4 };
  if (lf !== -1) return { index: lf, length: 2 };
  return { index: raw.length, length: 0 };
}

/** The message with header lines added on top (`Received`, `Authentication-Results`, DKIM). */
export function prependHeaders(raw: Buffer, headers: string): Buffer {
  if (!headers) return raw;
  const block = headers.endsWith('\n') ? headers : `${headers}\r\n`;
  return Buffer.concat([Buffer.from(block.replace(/\r?\n/g, '\r\n'), 'utf8'), raw]);
}

/** The message without these headers (and their folded lines): its `Bcc`, before it leaves. */
export function withoutHeaders(raw: Buffer, names: readonly string[]): Buffer {
  const { index } = headerEnd(raw);
  const head = raw.subarray(0, index).toString('latin1');
  const lowered = names.map((name) => `${name.toLowerCase()}:`);
  const lines = head.split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (/^[ \t]/.test(line)) {
      if (!skipping) kept.push(line);
      continue;
    }
    skipping = lowered.some((name) => line.toLowerCase().startsWith(name));
    if (!skipping) kept.push(line);
  }
  return Buffer.concat([Buffer.from(kept.join('\r\n'), 'latin1'), raw.subarray(index)]);
}

/** The header of a message, as text (what a bounce quotes of it). */
export function headerText(raw: Buffer): string {
  return raw.subarray(0, headerEnd(raw).index).toString('utf8');
}
