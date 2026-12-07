import type { RequirePermissions } from '@ismou-workspace/app-server';
import { typePermission } from '@ismou-workspace/contracts';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import { MAIL_API_PATHS } from '@ismou-workspace/mail-contracts/api';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { fetchRemoteImage, RemoteImageError } from './remote-image';

/** The remote pictures of messages, fetched for the reader by the server. */
export function createImageRoutes({
  requirePermissions,
  fetchImage = fetchRemoteImage,
}: {
  requirePermissions: RequirePermissions;
  fetchImage?: (url: string) => ReturnType<typeof fetchRemoteImage>;
}) {
  const readMail = requirePermissions(typePermission(MAILBOX_TYPE_ID, 'read'));
  return new Hono().get(MAIL_API_PATHS.image, readMail, async (context) => {
    const url = context.req.query('url');
    if (!url || url.length > 4096)
      throw new HTTPException(400, { message: 'Which picture: `?url=`.' });
    try {
      const image = await fetchImage(url);
      return context.body(new Uint8Array(image.body), 200, {
        'Content-Type': image.contentType,
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'inline',
      });
    } catch (error) {
      if (error instanceof RemoteImageError)
        throw new HTTPException(502, { message: error.message });
      throw error;
    }
  });
}
