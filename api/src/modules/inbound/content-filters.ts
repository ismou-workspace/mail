import { connect } from 'node:net';

export type SpamVerdict = 'reject' | 'spam' | 'clean';

/**
 * rspamd's verdict on a message (its `/checkv2`): `reject` refuses it, `add header`, `rewrite
 * subject` and `soft reject` file it as spam. A failure lets it through: filtering never loses mail.
 */
export async function rspamdVerdict(
  url: string,
  raw: Buffer,
  context: {
    ip: string;
    helo: string;
    from: string;
    recipients: readonly string[];
    hostname: string;
  },
  fetch: typeof globalThis.fetch = globalThis.fetch,
): Promise<SpamVerdict> {
  const headers = new Headers({
    IP: context.ip,
    Helo: context.helo,
    From: context.from,
    MTA: context.hostname,
  });
  for (const recipient of context.recipients) headers.append('Rcpt', recipient);
  try {
    const response = await fetch(new URL('/checkv2', url), {
      method: 'POST',
      headers,
      body: raw,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return 'clean';
    const { action } = (await response.json()) as { action?: string };
    if (action === 'reject') return 'reject';
    if (action === 'add header' || action === 'rewrite subject' || action === 'soft reject')
      return 'spam';
    return 'clean';
  } catch {
    return 'clean';
  }
}

/** clamd's verdict (`INSTREAM`): the virus's name, or `null`. A failure finds nothing. */
export function clamdVirus(address: string, raw: Buffer): Promise<string | null> {
  const separator = address.lastIndexOf(':');
  const host = address.slice(0, separator);
  const port = Number(address.slice(separator + 1));
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    let answer = '';
    const done = (virus: string | null) => {
      socket.destroy();
      resolve(virus);
    };
    socket.setTimeout(30_000, () => done(null));
    socket.on('error', () => done(null));
    socket.on('data', (chunk) => {
      answer += chunk.toString('utf8');
    });
    socket.on('end', () => {
      const found = /stream: (.+) FOUND/.exec(answer);
      done(found?.[1] ?? null);
    });
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const chunkSize = 64 * 1024;
      for (let offset = 0; offset < raw.length; offset += chunkSize) {
        const chunk = raw.subarray(offset, offset + chunkSize);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}
