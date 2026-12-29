import {
  entityKey,
  relayed,
  useAppSession,
  useEntityHandlers,
  useHasPermission,
} from '@ismou-workspace/app-react';
import { CORE_API_PATHS, type EntityHandler, fillPath } from '@ismou-workspace/contracts';
import {
  type InvitationState,
  InvitationStateSchema,
  MAIL_INVITATION_ACTIONS,
  MAIL_INVITATION_TYPE_ID,
} from '@ismou-workspace/mail-contracts';
import { useFormatLocale } from '@ismou-workspace/translations/react';
import { Button, Notice, Skeleton } from '@ismou-workspace/ui';
import { FactCard } from '@ismou-workspace/ui/rich';
import { fetchJson } from '@ismou-workspace/web-kit';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';

type Answer = 'accept' | 'tentative' | 'decline' | 'add';

const ANSWERED = {
  accept: 'accepted',
  tentative: 'tentative',
  decline: 'declined',
} as const;

function run(email: EmailEntity, appId: string, action: string): Promise<InvitationState> {
  const path = fillPath(CORE_API_PATHS.entityAction, {
    type: MAIL_INVITATION_TYPE_ID,
    providerId: email.providerId,
    ownerId: email.ownerId,
    entityId: email.id,
    action,
  });
  const query = new URLSearchParams({ kind: 'invitation', app: appId });
  return fetchJson(`${relayed(path)}?${query}`, InvitationStateSchema, { method: 'POST' });
}

/** When an event is, in the reader's words and time zone. */
function when(state: InvitationState, locale: string): string {
  if (!state.start) return '';
  const start = new Date(state.start);
  const end = state.end ? new Date(state.end) : undefined;
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    ...(state.allDay ? { timeZone: 'UTC' } : { timeStyle: 'short' }),
  });
  if (!end) return format.format(start);
  // An all-day end is the day after the last one.
  const last = state.allDay ? new Date(end.getTime() - 1) : end;
  return format.formatRange(start, last > start ? last : start);
}

/**
 * What an invitation says and what may be answered, by whichever app keeps calendars. Only for
 * the mailbox's owner; without such an app the attachment is all there is.
 */
export function InvitationCard({
  email,
  mailbox,
}: {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
}) {
  const { account } = useAppSession();
  const handlers = useEntityHandlers(MAIL_INVITATION_TYPE_ID);
  const looking = handlers.filter((one) => one.action === MAIL_INVITATION_ACTIONS.look);
  if (!email.data.invitation || mailbox?.ownerId !== account.id || looking.length === 0) {
    return null;
  }
  return <Card email={email} handlers={looking} />;
}

function Card({ email, handlers }: { email: EmailEntity; handlers: readonly EntityHandler[] }) {
  const t = useMessages();
  const locale = useFormatLocale();
  const respond = useHasPermission(`${MAIL_INVITATION_TYPE_ID}:respond`);
  const queryClient = useQueryClient();
  const fail = useFailure();
  const [busy, setBusy] = useState<Answer>();
  const key = ['mail-invitation', entityKey(email), handlers.map((one) => one.appId)];
  const { data, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const answers = await Promise.allSettled(
        handlers.map(async (handler) => ({
          handler,
          state: await run(email, handler.appId, MAIL_INVITATION_ACTIONS.look),
        })),
      );
      const found = answers.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
      const first = found.find((one) => one.state.known) ?? found[0];
      if (!first) throw new Error(t.invitation.failed);
      return first;
    },
    retry: false,
  });

  if (isError) {
    return (
      <Notice tone="warning" small action={{ label: t.common.retry, onAct: () => void refetch() }}>
        {t.invitation.failed}
      </Notice>
    );
  }
  if (!data) return <Skeleton className="h-32 w-full rounded-box" />;
  const { state, handler } = data;
  if (state.status === 'unreadable') return null;

  const answer = async (next: Answer) => {
    setBusy(next);
    try {
      const after = await run(email, handler.appId, next);
      queryClient.setQueryData(key, { handler, state: after });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(undefined);
    }
  };

  const several = state.count > 1;
  const cancelled = state.status === 'cancelled' || state.method === 'CANCEL';
  const outdated = state.status === 'outdated';
  const blocked = state.warning === 'sender' || !respond || cancelled || outdated;
  const guests = state.guests.join(', ');
  const facts = [
    { label: t.invitation.when, value: when(state, locale), strong: true },
    ...(state.repeats ? [{ label: t.invitation.repeats, value: t.invitation.yes }] : []),
    ...(state.location ? [{ label: t.invitation.place, value: state.location }] : []),
    ...(state.organizer ? [{ label: t.invitation.organizer, value: state.organizer }] : []),
    ...(guests ? [{ label: t.invitation.guests, value: guests }] : []),
    ...(several ? [{ label: t.invitation.events, value: String(state.count) }] : []),
  ].filter((fact) => fact.value);

  const line = cancelled
    ? t.invitation.cancelled
    : outdated
      ? t.invitation.replaced
      : state.method === 'REPLY' && state.replier && state.answer && state.answer !== 'needs-action'
        ? t.invitation.replied[state.answer](state.replier)
        : state.status === 'changed'
          ? t.invitation.changed
          : undefined;
  // Calendar answers only what it holds or was invited to (`known`); any other gets a 409.
  const asked = state.method === 'REQUEST' && !several && state.known;
  const addable = several || state.method === 'PUBLISH';

  return (
    <section aria-label={t.invitation.label} className="grid gap-2">
      {state.warning && (
        <Notice tone="warning" small>
          {state.warning === 'sender' ? t.invitation.notOrganizer : t.invitation.unverified}
        </Notice>
      )}
      <FactCard title={state.title} facts={facts} />
      {line && <p className="text-grey">{line}</p>}
      {!blocked && (
        <div className="flex flex-wrap gap-2">
          {asked &&
            (['accept', 'tentative', 'decline'] as const).map((action) => {
              const chosen = state.answer === ANSWERED[action];
              return (
                <Button
                  key={action}
                  variant={chosen ? 'ink' : 'mist'}
                  aria-pressed={chosen}
                  busy={busy === action}
                  disabled={busy !== undefined}
                  onClick={() => void answer(action)}
                >
                  {t.invitation[action]}
                </Button>
              );
            })}
          {addable && (
            <Button
              variant="tint"
              busy={busy === 'add'}
              disabled={state.status === 'applied'}
              onClick={() => void answer('add')}
            >
              {t.invitation.add}
            </Button>
          )}
        </div>
      )}
      {state.url && (
        <a href={state.url} className="justify-self-start underline">
          {t.invitation.openIn(handler.appName)}
        </a>
      )}
    </section>
  );
}
