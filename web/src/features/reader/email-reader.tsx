import { useEntityAbility, useEntityTypes } from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS, MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  AttachmentChip,
  Button,
  Caption,
  EmptyState,
  EntityMenu,
  EntityMenuButton,
  ErrorAlert,
  Identity,
  Inline,
  PageHeader,
  RowListSkeleton,
  Stack,
  TextLink,
} from '@ismou-workspace/ui';
import {
  ArrowBendDoubleUpLeftIcon,
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  EnvelopeSimpleIcon,
  PencilSimpleIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { remoteImageUrl } from '../../api/mail.api';
import { useMessages } from '../../translations';
import { draftCompose, forwardCompose, type QuoteTexts, replyCompose } from '../composer/compose';
import { useComposer } from '../composer/composer-provider';
import { displayName, formatRecipients } from '../composer/recipients';
import { mailboxOfEmail, useEmailActions } from '../emails/use-email-actions';
import { attachmentUrl, type EmailRef, useEmail, useEmailBody } from '../emails/use-emails';
import { useFileSize, useMailDates } from '../emails/use-mail-dates';
import { useMailLocation } from '../emails/use-mail-location';
import { providerOf, useMailboxes } from '../mailboxes/use-mailboxes';
import { senderListed, usePreferences, useSavePreferences } from '../settings/use-preferences';
import { EmailFrame } from './email-frame';
import { prepareHtml, textDocument } from './email-html';

/** A link people may follow to leave a list: on the web, or an email to send. */
function unsubscribeHref(value: string | null): string | null {
  return value && /^(https:|mailto:)/i.test(value) ? value : null;
}

/** One email, in the panel beside the list: who wrote it, to whom, its content and its files. */
export function EmailReader({ emailRef }: { emailRef: EmailRef }) {
  const t = useMessages();
  const location = useMailLocation();
  const dates = useMailDates();
  const fileSize = useFileSize();
  const composer = useComposer();
  const mailboxes = useMailboxes();
  const can = useEntityAbility();
  const mailboxType = useEntityTypes()?.get(MAILBOX_TYPE_ID);
  const actions = useEmailActions();
  const { preferences } = usePreferences();
  const savePreferences = useSavePreferences();
  const email = useEmail(emailRef);
  const body = useEmailBody(email.data);
  const [showRemote, setShowRemote] = useState(false);
  const markedSeen = useRef(false);

  const entity = email.data;
  const mailbox = entity && mailboxOfEmail(mailboxes.data?.entities, entity);
  const context = entity ? actions.contextOf(entity) : undefined;

  // Opened, it is read: once, and only where the account may mark it.
  useEffect(() => {
    if (!entity || entity.data.seen || !context?.writable || markedSeen.current) return;
    markedSeen.current = true;
    actions.markSeen(entity, true);
  }, [entity, context?.writable, actions]);

  if (email.isError) {
    return (
      <EmptyState
        variant="plain"
        icon={<EnvelopeSimpleIcon />}
        title={t.reader.gone}
        description={t.reader.goneHint}
        action={
          <Button variant="outline" size="sm" onClick={location.closeEmail}>
            {t.reader.close}
          </Button>
        }
      />
    );
  }
  if (!entity) {
    return (
      <div className="px-(--frame-gutter) py-8">
        <RowListSkeleton label={t.reader.loading} rows={4} />
      </div>
    );
  }

  const { data } = entity;
  const provider = mailbox && providerOf(mailboxes.data?.providers, mailbox);
  const canSend =
    mailbox?.data.capabilities.send === true &&
    can(mailbox, mailboxType, provider, MAILBOX_OPERATIONS.send);
  const sender = data.from?.address;
  const remoteAllowed =
    showRemote ||
    preferences.remoteImages === 'always' ||
    senderListed(preferences.imageSenders, sender);
  const inlineAttachments = data.attachments.filter((attachment) => attachment.inline);
  const files = data.attachments.filter((attachment) => !attachment.inline);
  const origin = window.location.origin;
  const prepared = body.data?.html
    ? prepareHtml(body.data.html, {
        remote: remoteAllowed,
        origin,
        remoteUrl: remoteImageUrl,
        inline: (contentId) => {
          const attachment = inlineAttachments.find((item) => item.contentId === contentId);
          return attachment && new URL(attachmentUrl(entity, attachment.id), origin).href;
        },
      })
    : undefined;
  const document = prepared?.html ?? (body.data ? textDocument(body.data.text ?? '', origin) : '');

  const quoteTexts: QuoteTexts = { ...t.quote, formatDate: dates.full };
  const source = mailbox && { mailbox, email: entity, body: body.data, texts: quoteTexts };
  const unverified =
    data.authentication !== null &&
    (data.authentication.dmarc === 'fail' ||
      (data.authentication.spf === 'fail' && data.authentication.dkim !== 'pass'));
  const unsubscribe = unsubscribeHref(data.unsubscribe);
  const subject = data.subject || t.list.noSubject;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-(--frame-clearance)">
        <Stack gap="lg" className="px-(--frame-gutter) py-8">
          <PageHeader
            title={subject}
            actions={
              <EntityMenu label={t.list.actionsFor(subject)} actions={actions.menuFor(entity)}>
                <Inline gap="xs">
                  <EntityMenuButton aria-label={t.list.actionsFor(subject)} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t.reader.close}
                    title={t.reader.close}
                    onClick={location.closeEmail}
                  >
                    <XIcon />
                  </Button>
                </Inline>
              </EntityMenu>
            }
          />
          <Inline gap="md" justify="between">
            <Identity
              title={displayName(data.from) || t.list.unknownSender}
              description={data.from?.name ? data.from.address : undefined}
            />
            <Caption>
              <time dateTime={data.date}>{dates.full(data.date)}</time>
            </Caption>
          </Inline>
          <Stack gap="xs">
            {data.to.length > 0 && <Caption>{t.reader.to(formatRecipients(data.to))}</Caption>}
            {data.cc.length > 0 && <Caption>{t.reader.cc(formatRecipients(data.cc))}</Caption>}
            {data.bcc.length > 0 && <Caption>{t.reader.bcc(formatRecipients(data.bcc))}</Caption>}
          </Stack>
          {data.draft && source && (
            <Alert variant="info">
              <PencilSimpleIcon />
              <AlertTitle>
                {data.scheduledAt
                  ? t.reader.scheduled(dates.full(data.scheduledAt))
                  : t.reader.draft}
              </AlertTitle>
              <AlertDescription>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => composer.compose(draftCompose(source.mailbox, entity, body.data))}
                >
                  {t.reader.editDraft}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {unverified && (
            <Alert variant="warning">
              <WarningIcon />
              <AlertTitle>{t.reader.unverified}</AlertTitle>
              <AlertDescription>{t.reader.unverifiedHint}</AlertDescription>
            </Alert>
          )}
          {prepared && prepared.blocked > 0 && !remoteAllowed && (
            <Alert variant="info">
              <AlertTitle>{t.reader.remoteBlocked}</AlertTitle>
              <AlertDescription>
                <Inline gap="sm" wrap>
                  <Button variant="outline" size="sm" onClick={() => setShowRemote(true)}>
                    {t.reader.showRemote}
                  </Button>
                  {sender && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        savePreferences.mutate({
                          imageSenders: [...preferences.imageSenders, sender.toLowerCase()],
                        })
                      }
                    >
                      {t.reader.alwaysFrom(sender)}
                    </Button>
                  )}
                </Inline>
              </AlertDescription>
            </Alert>
          )}
          <ErrorAlert title={t.reader.bodyFailed} error={body.error} />
          {body.data ? (
            <EmailFrame html={document} title={subject} />
          ) : (
            !body.isError && <RowListSkeleton label={t.reader.loading} rows={3} />
          )}
          {files.length > 0 && (
            <Stack gap="sm">
              <Caption>{t.reader.attachments(files.length)}</Caption>
              <Inline gap="sm" wrap>
                {files.map((attachment) => (
                  <AttachmentChip
                    key={attachment.id}
                    name={attachment.name}
                    contentType={attachment.contentType}
                    detail={fileSize(attachment.size)}
                    href={attachmentUrl(entity, attachment.id)}
                  />
                ))}
              </Inline>
            </Stack>
          )}
          {unsubscribe && (
            <Caption>
              <TextLink href={unsubscribe} external muted>
                {t.reader.unsubscribe}
              </TextLink>
            </Caption>
          )}
          <ErrorAlert title={t.actions.failed} error={actions.error} />
          {canSend && source && !data.draft && (
            <Inline gap="sm" wrap>
              <Button
                variant="outline"
                onClick={() => composer.compose(replyCompose(source, false))}
              >
                <ArrowBendUpLeftIcon />
                {t.reader.reply}
              </Button>
              <Button
                variant="outline"
                onClick={() => composer.compose(replyCompose(source, true))}
              >
                <ArrowBendDoubleUpLeftIcon />
                {t.reader.replyAll}
              </Button>
              <Button variant="outline" onClick={() => composer.compose(forwardCompose(source))}>
                <ArrowBendUpRightIcon />
                {t.reader.forward}
              </Button>
            </Inline>
          )}
        </Stack>
      </div>
    </div>
  );
}
