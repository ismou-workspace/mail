import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import {
  Badge,
  Button,
  EmptyState,
  EntityMenu,
  EntityMenuButton,
  ErrorAlert,
  Identity,
  Inline,
  PageHeader,
  RowAction,
  RowList,
  RowListItem,
  RowListSkeleton,
  RowMeta,
  RowSelect,
  RowTarget,
  SearchBox,
  SelectionBar,
  Stack,
  Text,
} from '@ismou-workspace/ui';
import {
  ArchiveIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  MagnifyingGlassIcon,
  PaperclipIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { Link } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useMailAssistant } from '../assistant/use-mail-assistant';
import { displayName } from '../composer/recipients';
import { useFolderName } from '../mailboxes/folders';
import { mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { useMailDates } from './use-mail-dates';
import { useMailLocation } from './use-mail-location';
import { mailboxOfMessage, useMessageActions } from './use-message-actions';
import { type MessageEntity, useBulkChange, useMessageList } from './use-messages';

export interface MessageListPanelProps {
  /** The reader is open beside the list. */
  compact: boolean;
}

/** Who a row names: the sender, or for what the mailbox sent, whom it went to. */
function counterpart(message: MessageEntity, sentFolder: boolean, t: (names: string) => string) {
  if (sentFolder || message.data.draft) {
    return t(message.data.to.map(displayName).join(', '));
  }
  return displayName(message.data.from);
}

/**
 * The list column: the folder's (or the search's) title, a search, then its messages, newest
 * first, more of them as people ask; rows picked together take one action.
 */
export function MessageListPanel({ compact }: MessageListPanelProps) {
  const t = useMessages();
  const location = useMailLocation();
  const { account } = useAppSession();
  const mailboxes = useMailboxes();
  const mailbox = mailboxOfKey(mailboxes.data?.entities, location.mailboxKey);
  const actions = useMessageActions();
  const bulk = useBulkChange();
  const folderName = useFolderName();
  const dates = useMailDates();
  const [now] = useState(() => new Date());
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [searchText, setSearchText] = useState(location.search);

  const scope = { mailbox, folder: location.folder, search: location.search };
  // A mailbox named in the address but not (or not yet) known: nothing is listed meanwhile.
  const waiting = location.mailboxKey !== null && !mailbox;
  const list = useMessageList(scope);
  const messages = waiting ? [] : list.messages;
  const folders = mailbox ? actions.folders.get(entityKey(mailbox)) : undefined;
  const folder = folders?.find(
    (item) => item.id === location.folder || item.role === location.folder,
  );
  const sentFolder = folder?.role === 'sent' || folder?.role === 'drafts';

  const title = location.search
    ? t.list.searchTitle
    : mailbox
      ? folderName(folder, location.folder === 'inbox' ? t.folders.inbox : ' ')
      : t.navigation.allInboxes;
  const description = location.search
    ? t.list.searchDescription(location.search)
    : mailbox
      ? mailbox.data.address
      : t.list.allDescription;

  useMailAssistant({ title, messages: list.data ? messages : undefined, folder: location.folder });

  const pickedMessages = messages.filter((message) => picked.has(entityKey(message)));
  const toggle = (message: MessageEntity, checked: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (checked) next.add(entityKey(message));
      else next.delete(entityKey(message));
      return next;
    });

  /** One change to the picked messages, mailbox by mailbox. */
  async function applyToPicked(action: 'read' | 'unread' | 'trash' | 'archive') {
    const groups = new Map<string, MessageEntity[]>();
    for (const message of pickedMessages) {
      const key = message.data.mailboxId + message.providerId + message.ownerId;
      groups.set(key, [...(groups.get(key) ?? []), message]);
    }
    setPicked(new Set());
    for (const group of groups.values()) {
      const [first] = group;
      if (!first) continue;
      const owner = mailboxOfMessage(mailboxes.data?.entities, first);
      if (!owner) continue;
      if (action === 'archive') {
        const archive = actions.contextOf(first).roleOf('archive');
        if (archive) {
          await bulk.mutateAsync({
            mailbox: owner,
            messages: group,
            action: 'move',
            folder: archive.id,
          });
        }
      } else {
        await bulk.mutateAsync({ mailbox: owner, messages: group, action });
      }
    }
  }

  function renderRow(message: MessageEntity) {
    const key = entityKey(message);
    const context = actions.contextOf(message);
    const { data } = message;
    const shared = message.ownerId !== account.id;
    const subject = data.subject || t.list.noSubject;
    return (
      <EntityMenu key={key} label={t.list.actionsFor(subject)} actions={actions.menuFor(message)}>
        <RowListItem
          selected={
            location.open !== undefined &&
            location.open.providerId === message.providerId &&
            location.open.ownerId === message.ownerId &&
            location.open.messageId === message.id
          }
        >
          {context.writable && (
            <RowSelect
              label={t.list.pick(subject)}
              checked={picked.has(key)}
              onCheckedChange={(checked) => toggle(message, checked)}
              selecting={picked.size > 0}
            />
          )}
          <RowTarget asChild>
            <Link to={location.messageTo(message)}>
              <Identity
                title={
                  <Text asChild strong={!data.seen}>
                    <span>
                      {counterpart(message, sentFolder, t.list.to) || t.list.unknownSender}
                    </span>
                  </Text>
                }
                badge={
                  <Inline gap="xs">
                    {data.draft && <Badge variant="danger">{t.list.draft}</Badge>}
                    {data.scheduledAt && <Badge variant="info">{t.list.scheduled}</Badge>}
                    {shared && !location.mailboxKey && (
                      <Badge variant="subtle">{context.mailbox?.data.address}</Badge>
                    )}
                  </Inline>
                }
                description={
                  <>
                    <Text asChild strong={!data.seen}>
                      <span>{subject}</span>
                    </Text>
                    {data.snippet ? ` · ${data.snippet}` : ''}
                  </>
                }
              />
              <RowMeta>
                <Inline gap="xs">
                  {data.attachments.some((attachment) => !attachment.inline) && (
                    <PaperclipIcon aria-label={t.list.attachments} />
                  )}
                  {data.flagged && <StarIcon weight="fill" aria-label={t.list.flagged} />}
                  <time dateTime={data.date} title={dates.full(data.date)}>
                    {dates.short(data.date, now)}
                  </time>
                </Inline>
              </RowMeta>
            </Link>
          </RowTarget>
          {context.writable && (
            <RowAction>
              {context.roleOf('archive') && !context.inRole('archive') && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t.actions.archive}
                  title={t.actions.archive}
                  onClick={() => actions.archive(message)}
                >
                  <ArchiveIcon />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.actions.trash}
                title={t.actions.trash}
                onClick={() => actions.trash(message)}
              >
                <TrashIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={data.seen ? t.actions.markUnread : t.actions.markRead}
                title={data.seen ? t.actions.markUnread : t.actions.markRead}
                onClick={() => actions.markSeen(message, !data.seen)}
              >
                {data.seen ? <EnvelopeSimpleIcon /> : <EnvelopeOpenIcon />}
              </Button>
              <EntityMenuButton aria-label={t.list.actionsFor(subject)} />
            </RowAction>
          )}
        </RowListItem>
      </EntityMenu>
    );
  }

  function renderBody() {
    if (list.isError) return <ErrorAlert title={t.list.loadFailed} error={list.error} />;
    if (!list.data || waiting) return <RowListSkeleton label={t.list.loading} rows={8} />;
    if (messages.length === 0) {
      return location.search ? (
        <EmptyState
          icon={<MagnifyingGlassIcon />}
          title={t.list.noResults}
          description={t.list.noResultsHint}
          action={
            <Button variant="outline" size="sm" onClick={() => location.setSearch('')}>
              {t.list.clearSearch}
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<TrayIcon />}
          title={mailboxes.data?.entities.length === 0 ? t.list.noMailbox : t.list.empty}
          description={mailboxes.data?.entities.length === 0 ? t.list.noMailboxHint : undefined}
          action={
            mailboxes.data?.entities.length === 0 ? (
              <Button asChild variant="outline" size="sm">
                <Link to={MAIL_WEB_PATHS.settings}>{t.list.openSettings}</Link>
              </Button>
            ) : undefined
          }
        />
      );
    }
    return (
      <Stack gap="md">
        <ErrorAlert title={t.actions.failed} error={actions.error ?? bulk.error} />
        <RowList aria-label={title}>{messages.map(renderRow)}</RowList>
        {list.hasNextPage && (
          <Button
            variant="outline"
            className="self-center"
            loading={list.isFetchingNextPage}
            onClick={() => list.fetchNextPage()}
          >
            {t.list.more}
          </Button>
        )}
      </Stack>
    );
  }

  const unavailable = list.providers?.filter((provider) => !provider.available) ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-(--frame-gutter) pt-8 pb-6">
        <Stack>
          <PageHeader title={title} description={compact ? undefined : description} />
          <SearchBox
            value={searchText}
            onValueChange={(value) => {
              setSearchText(value);
              if (!value) location.setSearch('');
            }}
            onSubmit={(value) => location.setSearch(value)}
            placeholder={t.list.searchPlaceholder}
            label={t.list.searchPlaceholder}
          />
        </Stack>
      </div>
      {/* Its messages end past the assistant's composer, when one floats over the panels. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-(--frame-clearance)">
        <Stack gap="md" className="px-(--frame-gutter) pb-10">
          {unavailable.map((provider) => (
            <Text key={provider.id} muted>
              {t.list.unavailable(provider.name)}
            </Text>
          ))}
          {renderBody()}
        </Stack>
      </div>
      <SelectionBar
        count={pickedMessages.length}
        label={t.list.picked(pickedMessages.length)}
        onClear={() => setPicked(new Set())}
      >
        <Button variant="ghost" size="sm" onClick={() => applyToPicked('read')}>
          <EnvelopeOpenIcon />
          {t.actions.markRead}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => applyToPicked('unread')}>
          <EnvelopeSimpleIcon />
          {t.actions.markUnread}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => applyToPicked('archive')}>
          <ArchiveIcon />
          {t.actions.archive}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => applyToPicked('trash')}>
          <TrashIcon />
          {t.actions.trash}
        </Button>
      </SelectionBar>
    </div>
  );
}
