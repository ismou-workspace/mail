import { entityKey } from '@ismou-workspace/app-react';
import {
  DocumentTitle,
  SearchFacets,
  SelectionBar,
  Split,
  useHeld,
  usePageTitle,
} from '@ismou-workspace/ui';
import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { EmailDrag, EmailDropBar, heldEmails } from '../features/actions/drag';
import { EmailDialogsProvider } from '../features/actions/email-dialogs';
import { RowShell } from '../features/actions/row-shell';
import { useMailKeys } from '../features/actions/use-mail-keys';
import { useMailPage } from '../features/actions/use-mail-page';
import { useEmailSelection, useSelectionActions } from '../features/actions/use-selection';
import { sendingAddresses } from '../features/compose/compose';
import { useComposer } from '../features/compose/compose-context';
import { EmailRows } from '../features/emails/email-list';
import {
  EmptyList,
  ListNotices,
  ListSkeleton,
  LoadFailed,
  NoMailbox,
} from '../features/emails/list-states';
import { TrashHead } from '../features/emails/trash-head';
import { type EmailEntity, useEmail, useEmailList } from '../features/emails/use-emails';
import { mailboxOfKey, useMailboxes } from '../features/mailboxes/use-mailboxes';
import { useMailDisplay } from '../features/places/mail-display';
import { useMailLocation } from '../features/places/use-mail-location';
import { AttachmentViewer } from '../features/reader/attachment-viewer';
import { ReaderActions } from '../features/reader/reader-actions';
import { ReadingPane } from '../features/reader/reading-pane';
import { ReplyInPlace } from '../features/reply/inline-reply';
import { FACETS, type FacetId, isOfFacet } from '../features/search/facets';
import { SearchDialog } from '../features/search/search-dialog';
import { MailFrame, usePlaceName } from '../features/shell/mail-frame';
import { useWide } from '../features/shell/use-wide';
import { useMessages } from '../translations';

function Page() {
  const t = useMessages();
  const data = useMailboxes();
  const { place, email: open, mailboxKey, only, search, show, ...location } = useMailLocation();
  const name = usePlaceName();
  const chosen = mailboxOfKey(data.mailboxes, mailboxKey);
  const loaded = useEmailList({ mailbox: chosen, place, only, search });
  const own = new Set(
    data.mailboxes.flatMap((one) => sendingAddresses(one).map((address) => address.toLowerCase())),
  );
  const [facet, setFacet] = useState<FacetId>('all');
  const searching = place.id === 'search';
  const list =
    searching && facet !== 'all'
      ? { ...loaded, emails: loaded.emails.filter((email) => isOfFacet(facet, email, own)) }
      : loaded;
  const listed = chosen ? [chosen] : data.mailboxes;
  const [advanced, setAdvanced] = useState(false);
  const display = useMailDisplay({
    mailboxes: data.mailboxes,
    list,
    extra: [
      {
        id: 'advanced',
        label: t.search.title,
        icon: MagnifyingGlassIcon,
        onSelect: () => setAdvanced(true),
      },
    ],
  });
  const [viewing, setViewing] = useState<{ email: EmailEntity; file: string }>();
  const unread = data.mailboxes.reduce((total, one) => total + (one.data.unread ?? 0), 0);
  usePageTitle(unread > 0 ? `(${unread}) ${name(place)}` : name(place));

  const wide = useWide();
  const current = open
    ? entityKey({ ...open, id: open.emailId })
    : wide && list.emails[0]
      ? entityKey(list.emails[0])
      : undefined;
  const { selection, chosen: picked, selectAll } = useEmailSelection(list.emails);
  const shown = useEmail(open);
  const reading = open ? shown.email : wide ? list.emails[0] : undefined;
  const composer = useComposer();
  const openEmail = (email: EmailEntity) => {
    // A draft is written again rather than read.
    if (place.id === 'drafts' && email.data.draft && !email.data.sending) {
      composer.open({ kind: 'draft', email });
    } else {
      location.open({ providerId: email.providerId, ownerId: email.ownerId, emailId: email.id });
    }
  };
  useMailKeys({
    emails: list.emails,
    open: reading,
    chosen: picked,
    onOpen: openEmail,
    clear: selection.clear,
  });
  useMailPage({
    place: name(place),
    search,
    emails: list.emails,
    open: open ? shown.email : undefined,
    mailboxes: data.mailboxes.map((one) => ({ data: one.data, key: entityKey(one) })),
    show: openEmail,
  });
  const bar = useSelectionActions(place, picked, { clear: selection.clear, selectAll });

  const emails = () => {
    if (list.failed) return <LoadFailed onRetry={list.refetch} />;
    if (list.isPending || data.isPending) return <ListSkeleton />;
    if (list.emails.length === 0) return <EmptyList />;
    return (
      <EmailRows
        place={place}
        list={list}
        mailboxes={data.mailboxes}
        all={!chosen}
        current={current}
        selection={selection}
        onOpen={openEmail}
        onOpenFile={(email, file) => setViewing({ email, file })}
        wrap={(email, row) => (
          <RowShell email={email} choosing={selection.choosing}>
            {row}
          </RowShell>
        )}
      />
    );
  };

  const noMailbox = !data.isPending && !data.failed && data.mailboxes.length === 0;
  const frame = (instead: ReactNode) => (
    <MailFrame tools={noMailbox ? undefined : display.tools} instead={instead}>
      {noMailbox ? (
        <NoMailbox />
      ) : (
        <>
          {display.tags}
          {searching && (
            <SearchFacets
              className="mb-3"
              query={search}
              onClear={() => show({ id: 'inbox' }, {})}
              selected={facet}
              onSelect={(id) => setFacet(id as FacetId)}
              families={FACETS.map((id) => ({
                id,
                label: t.search.facets[id],
                count: loaded.emails.filter((email) => isOfFacet(id, email, own)).length,
              }))}
            />
          )}
          <ListNotices data={data} list={list} />
          {(place.id === 'trash' || place.id === 'spam') && (
            <TrashHead
              folder={place.id}
              mailboxes={listed}
              count={list.hasMore ? undefined : list.emails.length}
            />
          )}
          <Split
            list={emails()}
            reading={
              (open || (wide && list.emails[0])) && (
                <ReadingPane
                  first={list.emails[0]}
                  mailboxes={data.mailboxes}
                  actions={(email) => <ReaderActions email={email} />}
                  reply={(email) => <ReplyInPlace email={email} />}
                />
              )
            }
            onBack={() => location.close()}
          />
        </>
      )}
      {advanced && <SearchDialog search={search} onClose={() => setAdvanced(false)} />}
      {viewing && (
        <AttachmentViewer
          email={viewing.email}
          first={viewing.file}
          onClose={() => setViewing(undefined)}
        />
      )}
    </MailFrame>
  );

  return (
    <EmailDrag emails={list.emails} chosen={picked} onDropped={selection.clear}>
      <Held emails={list.emails} chosen={picked}>
        {(held) =>
          frame(
            held ??
              (selection.choosing ? (
                <SelectionBar
                  count={picked.length}
                  actions={bar.actions}
                  onAskArtemis={bar.ask}
                  onDone={selection.clear}
                />
              ) : undefined),
          )
        }
      </Held>
    </EmailDrag>
  );
}

/** Inside the drag area, which says what is held: the bar is then its destinations. */
function Held({
  emails,
  chosen,
  children,
}: {
  emails: readonly EmailEntity[];
  chosen: readonly EmailEntity[];
  children: (instead: ReactNode) => ReactNode;
}) {
  const held = useHeld();
  return children(held ? <EmailDropBar held={heldEmails(held, emails, chosen)} /> : undefined);
}

/** Every list, and the email open beside it: one element, so the list keeps its scroll. */
export function MailPage() {
  return (
    <DocumentTitle appName="Mail">
      <EmailDialogsProvider>
        <Page />
      </EmailDialogsProvider>
    </DocumentTitle>
  );
}
