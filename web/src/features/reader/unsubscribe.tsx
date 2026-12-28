import {
  callEntityOperation,
  callEntityOperationJson,
  entityTarget,
  useUndoable,
} from '@ismou-workspace/app-react';
import { EMAIL_OPERATIONS, MailUnsubscribeResultSchema } from '@ismou-workspace/mail-contracts';
import { Button, Dialog } from '@ismou-workspace/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { displayName } from '../compose/recipients';
import { useMailDates } from '../emails/mail-dates';
import { type EmailEntity, refreshMail } from '../emails/use-emails';
import { useFailure } from '../shell/use-failure';
import { hostOf } from './open-host';

/** Leaving the list an email came from: at once, by email, or on the sender's site. */
export function Unsubscribe({ email }: { email: EmailEntity }) {
  const t = useMessages();
  const dates = useMailDates();
  const queryClient = useQueryClient();
  const { done } = useUndoable();
  const fail = useFailure();
  const [asking, setAsking] = useState<'one-click' | 'web'>();
  const [busy, setBusy] = useState(false);
  const { unsubscribe, unsubscribedAt, from } = email.data;
  const name = displayName(from);

  if (unsubscribedAt) {
    return (
      <p className="text-small text-grey">{t.reader.unsubscribedOn(dates.day(unsubscribedAt))}</p>
    );
  }
  if (!unsubscribe) return null;

  const website = () => {
    window.open(unsubscribe.url, '_blank', 'noopener,noreferrer');
    done({ message: t.reader.finishOnSite });
  };

  const leave = async () => {
    setBusy(true);
    try {
      const result = await callEntityOperationJson(
        entityTarget(email),
        EMAIL_OPERATIONS.unsubscribe,
        MailUnsubscribeResultSchema,
      );
      done({
        message: t.reader.unsubscribed(name),
        // An email asking for it is held like any other, and can be taken back.
        ...(result.state === 'sending' && {
          undo: async () => {
            await callEntityOperation(
              { ...entityTarget(email), id: result.id },
              EMAIL_OPERATIONS.cancelSend,
            );
            await refreshMail(queryClient);
          },
        }),
      });
    } catch (error) {
      // The list refused: its site is what is left.
      if (unsubscribe.kind === 'one-click' && hostOf(unsubscribe.url)) setAsking('web');
      else fail(error);
    } finally {
      setBusy(false);
      await refreshMail(queryClient);
    }
  };

  const ask = () => {
    if (unsubscribe.kind === 'email') void leave();
    else setAsking(unsubscribe.kind);
  };

  return (
    <div>
      <Button variant="bare" size="small" busy={busy} onClick={ask}>
        {t.reader.unsubscribe}
      </Button>
      <Dialog
        open={asking === 'one-click'}
        onClose={() => setAsking(undefined)}
        title={t.reader.unsubscribeFrom(name)}
        actions={
          <>
            <Button onClick={() => setAsking(undefined)}>{t.common.cancel}</Button>
            <Button
              variant="ink"
              onClick={() => {
                setAsking(undefined);
                void leave();
              }}
            >
              {t.reader.unsubscribeAction}
            </Button>
          </>
        }
      >
        <p>{t.reader.lastOne}</p>
      </Dialog>
      <Dialog
        open={asking === 'web'}
        onClose={() => setAsking(undefined)}
        title={t.reader.unsubscribe}
        actions={
          <>
            <Button onClick={() => setAsking(undefined)}>{t.reader.stay}</Button>
            <Button
              variant="ink"
              onClick={() => {
                setAsking(undefined);
                website();
              }}
            >
              {t.reader.openSite}
            </Button>
          </>
        }
      >
        <p>{t.reader.onSite(hostOf(unsubscribe.url) ?? unsubscribe.url)}</p>
      </Dialog>
    </div>
  );
}
