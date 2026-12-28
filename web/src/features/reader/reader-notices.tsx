import {
  callEntityOperation,
  callEntityOperationJson,
  entityOperationUrl,
  entityTarget,
  useDirectoryAccounts,
  useUndoable,
} from '@ismou-workspace/app-react';
import {
  EMAIL_OPERATIONS,
  MailDeliverySchema,
  MailSendResultSchema,
} from '@ismou-workspace/mail-contracts';
import { Button, DeliveryStatus, Notice } from '@ismou-workspace/ui';
import { fetchJson } from '@ismou-workspace/web-kit';
import { ClockIcon, EyeIcon, ImageIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { useComposer } from '../compose/compose-context';
import { useMailDates } from '../emails/mail-dates';
import { type EmailEntity, refreshMail } from '../emails/use-emails';
import { type MailboxEntity, useMailboxAbilities } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';

/** A sender whose mail fails the checks of who it claims to be. */
export function isDoubtful(email: EmailEntity): boolean {
  const checks = email.data.authentication;
  return (
    checks !== null &&
    (checks.dmarc === 'fail' || (checks.spf === 'fail' && checks.dkim !== 'pass'))
  );
}

const HOUR = 60 * 60 * 1000;
/** How the server's error starts when it stopped trying, rather than being refused. */
const GAVE_UP = 'Gave up after five days';

/** What one should know of an email before reading it, in this order, one of each at most. */
export function ReaderNotices({
  email,
  mailbox,
  hidden,
  onShowImages,
  onAlwaysImages,
}: {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
  /** Remote pictures held back. */
  hidden: boolean;
  onShowImages: () => void;
  onAlwaysImages: () => void;
}) {
  const t = useMessages();
  const dates = useMailDates();
  const abilities = useMailboxAbilities()(mailbox);
  const owners = useDirectoryAccounts(mailbox && !abilities.write ? [mailbox.ownerId] : []);
  const composer = useComposer();
  const queryClient = useQueryClient();
  const fail = useFailure();
  const { done } = useUndoable();
  const [busy, setBusy] = useState(false);
  const { sending, delivery, sendError } = email.data;
  const failedTo = delivery?.recipients.filter((one) => one.state === 'failed') ?? [];
  const waitingFor = delivery?.recipients.find((one) => one.state === 'waiting');
  const doubtful = isDoubtful(email);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      await refreshMail(queryClient);
    }
  };
  const cancel = () => callEntityOperation(entityTarget(email), EMAIL_OPERATIONS.cancelSend);
  const sendNow = () =>
    act(() =>
      callEntityOperationJson(entityTarget(email), EMAIL_OPERATIONS.send, MailSendResultSchema, {
        body: { at: null },
      }),
    );
  const edit = () =>
    act(async () => {
      const at = sending?.state === 'scheduled' ? new Date(sending.at) : undefined;
      if (sending) await cancel();
      composer.open({ kind: 'draft', email, ...(at && { at }) });
    });
  const tryNow = () =>
    act(async () => {
      const left = await fetchJson(
        entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.retryDelivery),
        MailDeliverySchema.nullable(),
        { method: 'POST' },
      );
      done({ message: left === null ? t.reader.delivered : t.reader.stillNoAnswer });
    });

  return (
    <div className="grid gap-2 empty:hidden">
      {mailbox && !abilities.write && (
        <Notice tone="info" icon={EyeIcon} small>
          {t.reader.viewOnly(owners.get(mailbox.ownerId)?.name ?? mailbox.data.address)}
        </Notice>
      )}
      {doubtful && (
        <Notice tone="danger" small title={t.reader.doubtful}>
          {t.reader.doubtfulText}
        </Notice>
      )}
      {sending?.state === 'scheduled' && (
        <Notice tone="info" icon={ClockIcon} small>
          {t.reader.scheduled(dates.moment(sending.at))}
          {abilities.send && (
            <span className="ml-3 inline-flex flex-wrap gap-2">
              <Button size="small" disabled={busy} onClick={edit}>
                {t.common.edit}
              </Button>
              <Button size="small" disabled={busy} onClick={sendNow}>
                {t.reader.sendNow}
              </Button>
            </span>
          )}
        </Notice>
      )}
      {sending?.state === 'held' && (
        <Notice
          tone="info"
          small
          {...(abilities.send && {
            action: { label: t.common.undo, onAct: () => void act(cancel) },
          })}
        >
          {t.list.sending}
        </Notice>
      )}
      {sendError !== null && (
        <Notice
          tone="danger"
          small
          title={t.reader.notSent}
          {...(abilities.send && { action: { label: t.common.edit, onAct: () => void edit() } })}
        >
          {sendError}
        </Notice>
      )}
      {delivery?.state === 'delayed' && (
        <DeliveryStatus
          state="late"
          action={{ label: t.reader.tryNow, onAct: () => void tryNow() }}
        >
          {t.reader.delayed(
            waitingFor?.address ?? '',
            Math.max(1, Math.floor((Date.now() - Date.parse(delivery.since)) / HOUR)),
            delivery.givesUpAt ? dates.moment(delivery.givesUpAt) : '',
          )}
        </DeliveryStatus>
      )}
      {delivery?.state === 'failed' && (
        <DeliveryStatus
          state="failed"
          {...(abilities.send && {
            action: {
              label: t.reader.sendAgain,
              onAct: () =>
                composer.open({
                  kind: 'draft',
                  email,
                  again: true,
                  to: failedTo.map((one) => one.address).join(', '),
                }),
            },
          })}
        >
          {failedTo.map((one) => (
            <span key={one.address} className="block">
              {one.error?.startsWith(GAVE_UP)
                ? t.reader.gaveUp(one.address.slice(one.address.indexOf('@') + 1))
                : t.reader.refused(one.address, one.error ?? '')}
            </span>
          ))}
        </DeliveryStatus>
      )}
      {hidden && !doubtful && (
        <Notice tone="warning" icon={ImageIcon} small>
          {t.reader.imagesHidden}
          <span className="ml-3 inline-flex flex-wrap gap-2">
            <Button size="small" onClick={onShowImages}>
              {t.reader.showImages}
            </Button>
            <Button size="small" onClick={onAlwaysImages}>
              {t.reader.alwaysImages}
            </Button>
          </span>
        </Notice>
      )}
    </div>
  );
}
