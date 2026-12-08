import { useEntityAbility, useEntityTypes } from '@ismou-workspace/app-react';
import { MAILBOX_OPERATIONS, MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  AttachmentChip,
  Button,
  ButtonGroup,
  Caption,
  EmptyState,
  EntityActionGroup,
  ErrorAlert,
  IconButton,
  Identity,
  Inline,
  MenuButton,
  PanelHeader,
  RowListSkeleton,
  Separator,
  Stack,
  TextLink,
} from '@ismou-workspace/ui';
import {
  ArrowBendDoubleUpLeftIcon,
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  EnvelopeSimpleIcon,
  ImageIcon,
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

/**
 * One email, in the panel beside the list: its subject, who wrote it and to whom, what can be
 * done with it (its actions on the left, replying on the right), then its files, then, across
 * the panel, its content.
 */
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
        <Stack gap="lg" className="px-(--frame-gutter) pt-8 pb-5">
          <PanelHeader
            title={subject}
            actions={
              <IconButton label={t.reader.close} icon={<XIcon />} onClick={location.closeEmail} />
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
          {data.to.length + data.cc.length + data.bcc.length > 0 && (
            <Stack gap="xs">
              {data.to.length > 0 && <Caption>{t.reader.to(formatRecipients(data.to))}</Caption>}
              {data.cc.length > 0 && <Caption>{t.reader.cc(formatRecipients(data.cc))}</Caption>}
              {data.bcc.length > 0 && <Caption>{t.reader.bcc(formatRecipients(data.bcc))}</Caption>}
            </Stack>
          )}
          {data.draft && source && (
            <Alert variant="info">
              <PencilSimpleIcon />
              <AlertTitle>
                {data.scheduledAt
                  ? t.reader.scheduled(dates.full(data.scheduledAt))
                  : t.reader.draft}
              </AlertTitle>
              <AlertAction>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => composer.compose(draftCompose(source.mailbox, entity, body.data))}
                >
                  {t.reader.editDraft}
                </Button>
              </AlertAction>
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
            <Alert variant="muted">
              <ImageIcon />
              <AlertTitle>{t.reader.remoteBlocked}</AlertTitle>
              <AlertAction>
                <Button variant="outline" size="sm" onClick={() => setShowRemote(true)}>
                  {t.reader.showRemote}
                </Button>
                {sender && (
                  <MenuButton
                    label={t.reader.remoteOptions}
                    items={[
                      {
                        id: 'always',
                        label: t.reader.alwaysFrom(sender),
                        onSelect: () =>
                          savePreferences.mutate({
                            imageSenders: [...preferences.imageSenders, sender.toLowerCase()],
                          }),
                      },
                    ]}
                  />
                )}
              </AlertAction>
            </Alert>
          )}
          <ErrorAlert title={t.actions.failed} error={actions.error} />
          <Inline gap="sm" justify="between" wrap>
            <EntityActionGroup
              label={t.list.actionsFor(subject)}
              actions={actions.menuFor(entity, { download: true })}
            />
            {canSend && source && !data.draft && (
              <ButtonGroup aria-label={t.reader.respond}>
                <IconButton
                  label={t.reader.reply}
                  icon={<ArrowBendUpLeftIcon />}
                  onClick={() => composer.compose(replyCompose(source, false))}
                />
                <IconButton
                  label={t.reader.replyAll}
                  icon={<ArrowBendDoubleUpLeftIcon />}
                  onClick={() => composer.compose(replyCompose(source, true))}
                />
                <IconButton
                  label={t.reader.forward}
                  icon={<ArrowBendUpRightIcon />}
                  onClick={() => composer.compose(forwardCompose(source))}
                />
              </ButtonGroup>
            )}
          </Inline>
        </Stack>
        <Separator />
        {files.length > 0 && (
          <>
            <Stack gap="sm" className="px-(--frame-gutter) py-5">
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
            <Separator />
          </>
        )}
        {body.isError && (
          <div className="px-(--frame-gutter) py-5">
            <ErrorAlert title={t.reader.bodyFailed} error={body.error} />
          </div>
        )}
        {body.data ? (
          <EmailFrame html={document} title={subject} />
        ) : (
          !body.isError && (
            <div className="px-(--frame-gutter) py-5">
              <RowListSkeleton label={t.reader.loading} rows={3} />
            </div>
          )
        )}
        {unsubscribe && (
          <div className="px-(--frame-gutter) py-5">
            <Caption>
              <TextLink href={unsubscribe} external muted>
                {t.reader.unsubscribe}
              </TextLink>
            </Caption>
          </div>
        )}
      </div>
    </div>
  );
}
