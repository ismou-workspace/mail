import { Notice, Skeleton } from '@ismou-workspace/ui';
import { useMemo } from 'react';
import { remoteImageUrl } from '../../api/mail.api';
import { useMessages } from '../../translations';
import { attachmentUrl, type EmailEntity, useEmailBody } from '../emails/use-emails';
import { EmailFrame } from './email-frame';
import { prepareHtml, textDocument } from './email-html';

/** What the body of an email shows, and the remote pictures it holds back. */
export function usePreparedBody(
  email: EmailEntity,
  { images, askLinks }: { images: boolean; askLinks: boolean },
) {
  const body = useEmailBody(email);
  const prepared = useMemo(() => {
    if (!body.data) return undefined;
    const origin = window.location.origin;
    const { html, text } = body.data;
    if (html === null) {
      return { html: text?.trim() ? textDocument(text) : null, blocked: 0 };
    }
    return prepareHtml(html, {
      remote: images,
      origin,
      remoteUrl: remoteImageUrl,
      askLinks,
      inline: (contentId) => {
        const found = email.data.attachments.find((one) => one.contentId === contentId);
        return found && new URL(attachmentUrl(email, found.id), origin).href;
      },
    });
  }, [body.data, images, askLinks, email]);
  return { ...body, prepared };
}

export function EmailBody({ body }: { body: ReturnType<typeof usePreparedBody> }) {
  const t = useMessages();
  if (body.isError) {
    return (
      <Notice
        tone="danger"
        title={t.reader.bodyFailed}
        small
        action={{ label: t.common.retry, onAct: () => void body.refetch() }}
      />
    );
  }
  if (!body.prepared) {
    return (
      <div className="grid gap-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (body.prepared.html === null) return <p className="text-grey">{t.reader.noText}</p>;
  return <EmailFrame html={body.prepared.html} title={t.reader.content} />;
}
