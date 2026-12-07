import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';

export const REMOTE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
/** Pictures a browser shows without running anything (no SVG). */
const IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export class RemoteImageError extends Error {}

export interface RemoteImage {
  contentType: string;
  body: Buffer;
}

/** Whether an address is one of the Internet's: never this server's, its network's or a reserved one. */
export function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === 'unicast';
  } catch {
    return false;
  }
}

/** Resolves a name to its public addresses only: what the request connects to is what was checked. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    if (error) {
      callback(error, '', 0);
      return;
    }
    const allowed = addresses.filter((entry) => isPublicAddress(entry.address));
    if (allowed.length === 0) {
      callback(Object.assign(new Error('Not a public address.'), { code: 'EACCES' }), '', 0);
      return;
    }
    if ((options as { all?: boolean }).all) {
      (callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, allowed);
    } else {
      const [first] = allowed;
      callback(null, first?.address ?? '', first?.family ?? 4);
    }
  });
};

function get(url: URL, lookup: LookupFunction): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        method: 'GET',
        lookup,
        timeout: TIMEOUT_MS,
        headers: {
          accept: 'image/*',
          'user-agent': 'Mozilla/5.0 (compatible; IsmouMail image proxy)',
        },
      },
      resolve,
    );
    request.on('timeout', () =>
      request.destroy(new RemoteImageError('The picture took too long.')),
    );
    request.on('error', reject);
    request.end();
  });
}

/**
 * A picture a message shows from elsewhere, fetched by the server so its sender never sees the
 * reader (their address, when they read): from public addresses only (a message can't make the
 * server reach its own network), pictures only, 5 MB at most.
 */
export async function fetchRemoteImage(
  address: string,
  lookup: LookupFunction = publicLookup,
): Promise<RemoteImage> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new RemoteImageError('Not a URL.');
  }
  for (let redirects = 0; ; redirects += 1) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new RemoteImageError('Not a web address.');
    if (url.username || url.password) throw new RemoteImageError('Not a picture address.');
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (ipaddr.isValid(literal) && !isPublicAddress(literal))
      throw new RemoteImageError('Not a public address.');
    const response = await get(url, lookup).catch((error: Error) => {
      throw error instanceof RemoteImageError ? error : new RemoteImageError(error.message);
    });
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && response.headers.location) {
      response.resume();
      if (redirects >= MAX_REDIRECTS) throw new RemoteImageError('Too many redirects.');
      url = new URL(response.headers.location, url);
      continue;
    }
    if (status !== 200) {
      response.resume();
      throw new RemoteImageError(`The server answered ${status}.`);
    }
    const contentType =
      (response.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!IMAGE_TYPES.has(contentType)) {
      response.resume();
      throw new RemoteImageError('Not a picture.');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      size += (chunk as Buffer).length;
      if (size > REMOTE_IMAGE_MAX_BYTES) {
        response.destroy();
        throw new RemoteImageError('The picture is too large.');
      }
      chunks.push(chunk as Buffer);
    }
    return { contentType, body: Buffer.concat(chunks) };
  }
}
