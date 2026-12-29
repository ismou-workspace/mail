import { AppAccount, AppBar } from '@ismou-workspace/app-react';
import { AppPage, PageHead, Words } from '@ismou-workspace/ui';
import type { ReactNode } from 'react';
import { useHref, useNavigate } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useComposer } from '../compose/compose-context';
import { FolderActions } from '../folders/folder-actions';
import { mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { type Place, TOP_PLACES, type TopPlace, topPlaceOf } from '../places/places';
import { useMailLocation } from '../places/use-mail-location';

/** What a list's page is called. */
export function usePlaceName(): (place: Place) => string {
  const t = useMessages();
  return (place) =>
    place.id === 'folder' ? place.path.split('/').join(' / ') : t.places[place.id];
}

export interface MailFrameProps {
  /** At the right of the words or of the head: what filters and displays. */
  tools?: ReactNode;
  /** The word lit, when the address shows no list. */
  top?: TopPlace;
  /** In place of the bar while something is selected or dragged. */
  instead?: ReactNode;
  /** An email open on a phone: its head is its subject, with the way back, in place of the words. */
  reading?: { title: string; onBack: () => void };
  children: ReactNode;
}

/** The frame of the lists: the four words, or the head of a folder one has gone into. */
export function MailFrame({ top: lit, tools, instead, reading, children }: MailFrameProps) {
  const t = useMessages();
  const navigate = useNavigate();
  const { place, mailboxKey, show } = useMailLocation();
  const name = usePlaceName();
  const hrefs: Record<TopPlace, string> = {
    inbox: useHref(MAIL_WEB_PATHS.inbox),
    starred: useHref(MAIL_WEB_PATHS.starred),
    sent: useHref(MAIL_WEB_PATHS.sent),
    folders: useHref(MAIL_WEB_PATHS.folders),
  };
  const top = lit ?? topPlaceOf(place);
  const chosen = mailboxOfKey(useMailboxes().mailboxes, mailboxKey);
  const inside = !lit && place.id !== 'search' && top === 'folders';
  const composer = useComposer();
  const bar = (
    <AppBar
      add={{
        label: t.shortcuts.compose,
        onAct: () => composer.open({ kind: 'new', ...(chosen && { mailbox: chosen }) }),
      }}
      {...(instead !== undefined && { instead })}
    />
  );
  const goTo = (id: TopPlace) =>
    id === 'folders'
      ? navigate(
          MAIL_WEB_PATHS.folders + (mailboxKey ? `?mailbox=${encodeURIComponent(mailboxKey)}` : ''),
        )
      : show({ id }, { only: [] });

  const heading = reading ? (
    <PageHead title={reading.title} onBack={reading.onBack} account={<AppAccount />} />
  ) : inside ? (
    <PageHead
      title={name(place)}
      path={[{ label: t.places.folders, onSelect: () => goTo('folders') }]}
      onBack={() => goTo('folders')}
      tools={
        <>
          {tools}
          {place.id === 'folder' && <FolderActions path={place.path} />}
        </>
      }
      account={<AppAccount />}
    />
  ) : undefined;

  return (
    <AppPage
      {...(heading
        ? {
            head: heading,
          }
        : {
            words: (
              <Words
                places={TOP_PLACES.map((id) => ({ id, label: t.places[id], href: hrefs[id] }))}
                current={top ?? ''}
                onSelect={(id) => goTo(id as TopPlace)}
              />
            ),
            tools,
            account: <AppAccount />,
          })}
      bar={bar}
    >
      {children}
    </AppPage>
  );
}
