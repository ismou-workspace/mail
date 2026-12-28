import {
  fetchFromPublicWeb,
  PUBLIC_IMAGE_TYPES,
  PublicWebError,
} from '@ismou-workspace/server-kit';

export const REMOTE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** A picture that couldn't be fetched (refused, unreachable, too large, not a picture). */
export { PublicWebError as RemoteImageError };

export interface RemoteImage {
  contentType: string;
  body: Buffer;
}

/**
 * A picture an email shows from elsewhere, fetched by the server so its sender never sees the
 * reader (their address, when they read): from public addresses only (an email can't make the
 * server reach its own network), pictures only (never SVG), 5 MB at most.
 */
export async function fetchRemoteImage(address: string): Promise<RemoteImage> {
  const { contentType, body } = await fetchFromPublicWeb(address, {
    accept: 'image/*',
    contentTypes: PUBLIC_IMAGE_TYPES,
    maxBytes: REMOTE_IMAGE_MAX_BYTES,
    client: 'IsmouMail image proxy',
  });
  return { contentType, body };
}
