import { Button, CodeBlock, Dialog, Skeleton } from '@ismou-workspace/ui';
import { useQuery } from '@tanstack/react-query';
import { useMessages } from '../../translations';
import { type EmailEntity, rawUrl } from '../emails/use-emails';
import { download } from './attachment-files';

/** How much of the original shows. */
const SHOWN = 200 * 1024;

export const emlName = (email: EmailEntity) =>
  `${email.data.subject.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'email'}.eml`;

/** The email as it was received or sent. */
export function OriginalDialog({ email, onClose }: { email: EmailEntity; onClose: () => void }) {
  const t = useMessages();
  const raw = useQuery({
    queryKey: ['mail-original', email.providerId, email.ownerId, email.id],
    queryFn: async ({ signal }) => {
      const response = await fetch(rawUrl(email), { signal });
      if (!response.ok) throw new Error(response.statusText);
      return (await response.text()).slice(0, SHOWN);
    },
    gcTime: 0,
  });
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t.reader.original}
      actions={
        <>
          <Button onClick={() => download(rawUrl(email), emlName(email))}>
            {t.reader.downloadEml}
          </Button>
          <Button variant="ink" onClick={onClose}>
            {t.common.close}
          </Button>
        </>
      }
    >
      {raw.isError ? (
        <p>{t.reader.bodyFailed}</p>
      ) : raw.data === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <CodeBlock code={raw.data} className="max-h-96 overflow-auto" />
      )}
    </Dialog>
  );
}
