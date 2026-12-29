import { Notice, Skeleton } from '@ismou-workspace/ui';
import { useMemo } from 'react';
import { remoteImageUrl } from '../../api/mail.api';
import { useMessages } from '../../translations';
import { attachmentUrl, type EmailEntity, useEmailBody } from '../emails/use-emails';
import { EmailFrame } from './email-frame';
import { prepareHtml } from './email-html';

/** A link in a plain text: an address that starts with its scheme. */
const ADDRESS = /(https?:\/\/[^\s<>"]+)/g;

/** An email without HTML: its text as written, in the app's reading size, its addresses linked. */
function PlainText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap text-reading wrap-anywhere">
      {text.split(ADDRESS).map((part, at) =>
        // `split` with a group puts the addresses at the odd places.
        at % 2 === 1 ? (
          <a key={at} href={part} target="_blank" rel="noopener noreferrer" className="underline">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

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
      return { html: null, text: text?.trim() ? text : null, blocked: 0 };
    }
    return {
      ...prepareHtml(html, {
        remote: images,
        origin,
        remoteUrl: remoteImageUrl,
        askLinks,
        inline: (contentId) => {
          const found = email.data.attachments.find((one) => one.contentId === contentId);
          return found && new URL(attachmentUrl(email, found.id), origin).href;
        },
      }),
      text: null,
    };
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
  if (body.prepared.html === null) {
    return body.prepared.text ? (
      <PlainText text={body.prepared.text} />
    ) : (
      <p className="text-grey">{t.reader.noText}</p>
    );
  }
  return <EmailFrame html={body.prepared.html} title={t.reader.content} />;
}
