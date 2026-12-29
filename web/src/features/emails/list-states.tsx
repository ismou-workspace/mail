import { useAppSession, useLauncher } from '@ismou-workspace/app-react';
import {
  Button,
  Empty,
  FailureBanner,
  Notice,
  PartialFailure,
  Skeleton,
} from '@ismou-workspace/ui';
import { useMessages } from '../../translations';
import { useSettingsUrl } from '../mailboxes/settings-url';
import type { useMailboxes } from '../mailboxes/use-mailboxes';
import { useMailLocation } from '../places/use-mail-location';
import { useOnline } from '../shell/use-online';
import type { EmailList } from './use-emails';

/** The shape of a list and its pane while they come. */
export function ListSkeleton() {
  const t = useMessages();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t.states.loading}
      className="grid grid-cols-[minmax(300px,380px)_minmax(0,1fr)] gap-7 narrow:grid-cols-[minmax(240px,300px)_minmax(0,1fr)] narrow:gap-4 phone:grid-cols-1"
    >
      <div className="grid gap-2">
        {['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((row) => (
          <Skeleton key={row} className="h-15 w-full rounded-inner" />
        ))}
      </div>
      <Skeleton className="h-96 w-full rounded-box phone:hidden" />
    </div>
  );
}

/** A list that did not load: inline where it was, in its column, with "Try again". */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const t = useMessages();
  return (
    <FailureBanner title={t.states.failedTitle} onRetry={onRetry}>
      {t.states.failedText}
    </FailureBanner>
  );
}

/** What is wrong above a list: offline, a mailbox that doesn't answer, a source that doesn't. */
export function ListNotices({
  data,
  list,
}: {
  data: ReturnType<typeof useMailboxes>;
  list: EmailList;
}) {
  const t = useMessages();
  const online = useOnline();
  const settings = useSettingsUrl();
  const { account } = useAppSession();
  const { place, mailboxKey } = useMailLocation();
  const broken =
    place.id === 'inbox' && !mailboxKey
      ? data.mailboxes.filter((mailbox) => mailbox.data.status.state === 'error')
      : [];
  const silent = [...(list.providers ?? []), ...data.silent].filter(
    (provider, at, all) =>
      !provider.available &&
      provider.consented !== false &&
      all.findIndex((one) => one.id === provider.id) === at,
  );
  return (
    <div className="mb-3 grid gap-2 empty:hidden">
      {!online && <Notice tone="warning" small title={t.states.offline} />}
      {broken.map((mailbox) => (
        <Notice
          key={mailbox.id}
          tone="warning"
          small
          {...(mailbox.ownerId === account.id && {
            action: { label: t.states.fix, href: settings('mailbox', mailbox.id) },
          })}
        >
          {t.states.broken(mailbox.data.address)}
        </Notice>
      ))}
      {silent.map((provider) => (
        <PartialFailure
          key={provider.id}
          sources={[provider.name]}
          title={t.states.partial(provider.name)}
          onRetry={() => {
            list.refetch();
            data.refetch();
          }}
        />
      ))}
    </div>
  );
}

/** A list with nothing in it, said as its place says it. */
export function EmptyList() {
  const t = useMessages();
  const launcher = useLauncher();
  const { place, only, search, show } = useMailLocation();
  if (only.length > 0) {
    return (
      <Empty
        title={t.states.noMatch}
        action={
          <Button variant="white" onClick={() => show(place, { only: [] })}>
            {t.states.clearFilters}
          </Button>
        }
      />
    );
  }
  switch (place.id) {
    case 'search': {
      const artemis = launcher.data?.entries.some((entry) => entry.id === 'artemis');
      return (
        <Empty
          title={t.states.noResults(search)}
          action={
            <Button variant="white" onClick={() => show({ id: 'inbox' }, { search: '' })}>
              {t.states.clearSearch}
            </Button>
          }
        >
          {artemis ? t.states.noResultsText : t.states.noResultsAlone}
        </Empty>
      );
    }
    case 'inbox':
      return <Empty title={t.states.emptyInbox}>{t.states.emptyInboxText}</Empty>;
    case 'starred':
      return <Empty title={t.states.emptyStarred}>{t.states.emptyStarredText}</Empty>;
    case 'sent':
      return <Empty title={t.states.emptySent} />;
    case 'drafts':
      return <Empty title={t.states.emptyDrafts} />;
    case 'scheduled':
      return <Empty title={t.states.emptyScheduled}>{t.states.emptyScheduledText}</Empty>;
    default:
      return <Empty title={t.states.emptyFolder} />;
  }
}

export function NoMailbox() {
  const t = useMessages();
  const settings = useSettingsUrl();
  return (
    <Empty
      title={t.states.noMailbox}
      action={
        <Button variant="ink" onClick={() => window.location.assign(settings('main'))}>
          {t.states.addMailbox}
        </Button>
      }
    >
      {t.states.noMailboxText}
    </Empty>
  );
}

export function EmailGone() {
  const t = useMessages();
  const { close } = useMailLocation();
  return (
    <Empty
      title={t.states.goneTitle}
      action={
        <Button variant="white" onClick={() => close()}>
          {t.states.goneBack}
        </Button>
      }
    >
      {t.states.goneText}
    </Empty>
  );
}
