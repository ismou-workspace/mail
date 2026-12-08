import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import {
  AttachmentChip,
  Badge,
  Button,
  EmptyState,
  EntityMenu,
  EntityMenuButton,
  ErrorAlert,
  Identity,
  Inline,
  LetterMark,
  PageHeader,
  RowAction,
  RowLead,
  RowList,
  RowListItem,
  RowListSkeleton,
  RowMeta,
  RowSubline,
  RowTarget,
  SelectionBar,
  Stack,
  Text,
  UnreadDot,
  useDragSource,
} from '@ismou-workspace/ui';
import {
  ArchiveIcon,
  EnvelopeOpenIcon,
  EnvelopeSimpleIcon,
  MagnifyingGlassIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useMailAssistant } from '../assistant/use-mail-assistant';
import { draftCompose } from '../composer/compose';
import { useComposer } from '../composer/composer-provider';
import { displayName } from '../composer/recipients';
import { EmptyTrashDialog } from '../mailboxes/folder-dialogs';
import { useFolderName } from '../mailboxes/folders';
import { mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { EMAIL_DRAG_TYPE, useMailSelection } from './mail-selection';
import { type ManyChange, mailboxOfEmail, useEmailActions } from './use-email-actions';
import { attachmentUrl, type EmailEntity, emailBodyQuery, useEmailList } from './use-emails';
import { useMailDates } from './use-mail-dates';
import { useMailLocation } from './use-mail-location';

export interface EmailListPanelProps {
  /** The reader is open beside the list. */
  compact: boolean;
}

/** Who a row names: the sender, or for what the mailbox sent, whom it went to. */
function counterpart(email: EmailEntity, sentFolder: boolean, t: (names: string) => string) {
  if (sentFolder || email.data.draft) {
    return t(email.data.to.map(displayName).join(', '));
  }
  return displayName(email.data.from);
}

/** Whose letter a row's mark shows: the sender, or the first one a sent email went to. */
function markOf(email: EmailEntity, sentFolder: boolean) {
  return displayName(sentFolder || email.data.draft ? email.data.to[0] : email.data.from);
}

/** The files a row names under its first line; past them, how many more. */
const SHOWN_FILES = 3;

interface EmailRowProps {
  email: EmailEntity;
  /** Listed in a sent or drafts folder: the row names whom it went to. */
  sentFolder: boolean;
  /** Open in the reader beside the list: one row at most. */
  open: boolean;
  /** Listed among several mailboxes' emails: the row names its mailbox when it is shared. */
  mixed: boolean;
  now: Date;
  actions: ReturnType<typeof useEmailActions>;
  /** The emails picked, among those listed. */
  pickedEmails: readonly EmailEntity[];
  onOpenDraft: (email: EmailEntity) => void;
}

/**
 * One email: its sender's letter, which picks it (apart from opening it, which the rest of the
 * row does), who wrote it and its subject, bold until read, then quieter, its files under them,
 * each downloading.
 * Dragged onto a folder of the sidebar, it moves there with the other picked ones; dragged while
 * not picked, it is picked alone first. Its menu acts the same way: on the picked emails when it
 * is one of them, else it is picked alone first.
 */
function EmailRow({
  email,
  sentFolder,
  open,
  mixed,
  now,
  actions,
  pickedEmails,
  onOpenDraft,
}: EmailRowProps) {
  const t = useMessages();
  const { account } = useAppSession();
  const location = useMailLocation();
  const dates = useMailDates();
  const selection = useMailSelection();
  const key = entityKey(email);
  const context = actions.contextOf(email);
  const { data } = email;
  const picked = selection.picked.has(key);
  const subject = data.subject || t.list.noSubject;
  const who = counterpart(email, sentFolder, t.list.to) || t.list.unknownSender;
  const dragged = picked ? selection.picked.size : 1;
  const files = data.attachments.filter((attachment) => !attachment.inline);
  const trashLabel = context.draft
    ? t.actions.deleteDraft
    : context.trashed
      ? t.actions.deleteForever
      : t.actions.trash;
  const drag = useDragSource(
    {
      type: EMAIL_DRAG_TYPE,
      id: key,
      label: dragged > 1 ? t.list.dragged(dragged) : subject,
    },
    {
      disabled: !context.writable || context.fixed,
      onStart: () => {
        if (!picked) selection.setPicked(new Set([key]));
      },
    },
  );

  const target = (
    <>
      <Identity
        emphasis={data.seen ? 'plain' : 'strong'}
        icon={!data.seen && <UnreadDot label={t.list.unread} />}
        title={who}
        badge={
          <Inline gap="xs">
            {data.draft && <Badge variant="danger">{t.list.draft}</Badge>}
            {data.scheduledAt && <Badge variant="info">{t.list.scheduled}</Badge>}
            {email.ownerId !== account.id && mixed && (
              <Badge variant="subtle">{context.mailbox?.data.address}</Badge>
            )}
          </Inline>
        }
        description={subject}
      />
      <RowMeta strong={!data.seen}>
        <Inline gap="xs">
          {data.flagged && <StarIcon weight="fill" aria-label={t.list.flagged} />}
          <time dateTime={data.date} title={dates.full(data.date)}>
            {dates.short(data.date, now)}
          </time>
        </Inline>
      </RowMeta>
    </>
  );
  return (
    <EntityMenu
      label={
        picked && pickedEmails.length > 1
          ? t.list.picked(pickedEmails.length)
          : t.list.actionsFor(subject)
      }
      actions={picked ? actions.menuForItems(pickedEmails) : actions.menuFor(email)}
      onOpen={() => {
        if (!picked) selection.setPicked(new Set([key]));
      }}
    >
      <RowListItem selected={open} read={data.seen}>
        <RowLead>
          <LetterMark
            name={markOf(email, sentFolder)}
            checked={picked}
            label={t.list.pick(subject)}
            onCheckedChange={
              context.writable ? (checked) => selection.toggle(email, checked) : undefined
            }
          />
        </RowLead>
        {data.draft && context.mailbox ? (
          <RowTarget ref={drag.ref} {...drag.props} onClick={() => onOpenDraft(email)}>
            {target}
          </RowTarget>
        ) : (
          <RowTarget ref={drag.ref} {...drag.props} asChild>
            <Link to={location.emailTo(email)}>{target}</Link>
          </RowTarget>
        )}
        {files.length > 0 && (
          <RowSubline aria-label={t.list.attachments}>
            {files.slice(0, SHOWN_FILES).map((attachment) => (
              <AttachmentChip
                key={attachment.id}
                size="sm"
                name={attachment.name}
                contentType={attachment.contentType}
                href={attachmentUrl(email, attachment.id)}
              />
            ))}
            {files.length > SHOWN_FILES && (
              <Badge variant="subtle">{t.list.moreAttachments(files.length - SHOWN_FILES)}</Badge>
            )}
          </RowSubline>
        )}
        {context.writable && (
          <RowAction>
            {context.roleOf('archive') && !context.inRole('archive') && !context.fixed && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t.actions.archive}
                title={t.actions.archive}
                onClick={() => actions.archive(email)}
              >
                <ArchiveIcon />
              </Button>
            )}
            {(context.draft ? context.deletable : !context.trashed || context.forever) && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={trashLabel}
                title={trashLabel}
                onClick={() => actions.trash(email)}
              >
                <TrashIcon />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={data.seen ? t.actions.markUnread : t.actions.markRead}
              title={data.seen ? t.actions.markUnread : t.actions.markRead}
              onClick={() => actions.markSeen(email, !data.seen)}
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

/**
 * The list column: the folder's (or the search's, made in the sidebar) title, then its emails,
 * newest first, more of them as people ask; rows picked together take one action, or are dragged
 * onto a folder. A draft opens in the composer.
 */
export function EmailListPanel({ compact }: EmailListPanelProps) {
  const t = useMessages();
  const location = useMailLocation();
  const mailboxes = useMailboxes();
  const mailbox = mailboxOfKey(mailboxes.data?.entities, location.mailboxKey);
  const actions = useEmailActions();
  const folderName = useFolderName();
  const [now] = useState(() => new Date());
  const { picked, setPicked, setListed } = useMailSelection();
  const composer = useComposer();
  const queryClient = useQueryClient();

  const scope = { mailbox, folder: location.folder, search: location.search };
  // A mailbox named in the address but not (or not yet) known: nothing is listed meanwhile.
  const waiting = location.mailboxKey !== null && !mailbox;
  const list = useEmailList(scope);
  const emails = waiting ? [] : list.emails;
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

  useMailAssistant({ title, emails: list.data ? emails : undefined, folder: location.folder });

  const pickedEmails = emails.filter((email) => picked.has(entityKey(email)));
  // What a drag onto a folder carries is found among the emails listed.
  setListed(emails);
  // Another folder, mailbox or search: what was picked is left behind.
  const { mailboxKey, folder: folderKey, search } = location;
  useEffect(() => {
    if (mailboxKey !== undefined || folderKey !== undefined || search !== undefined) {
      setPicked(new Set());
    }
  }, [mailboxKey, folderKey, search, setPicked]);

  /** A draft goes back to the composer, its body fetched first. */
  async function openDraft(email: EmailEntity) {
    const mailbox = mailboxOfEmail(mailboxes.data?.entities, email);
    if (!mailbox) return;
    const body = await queryClient.fetchQuery(emailBodyQuery(email)).catch(() => undefined);
    composer.compose(draftCompose(mailbox, email, body));
  }

  /** One change to the picked emails, which are let go. */
  function applyToPicked(change: ManyChange) {
    setPicked(new Set());
    void actions.applyMany(pickedEmails, change);
  }
  // In the trash, what is picked is deleted for good rather than trashed again.
  const pickedTrashed =
    pickedEmails.length > 0 && pickedEmails.every((email) => actions.contextOf(email).trashed);
  const trash = mailbox && folder?.role === 'trash' ? { mailbox, folder } : undefined;
  const [emptying, setEmptying] = useState(false);

  function renderBody() {
    if (list.isError) return <ErrorAlert title={t.list.loadFailed} error={list.error} />;
    if (!list.data || waiting) return <RowListSkeleton label={t.list.loading} rows={8} />;
    if (emails.length === 0) {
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
        <ErrorAlert title={t.actions.failed} error={actions.error} />
        <RowList aria-label={title}>
          {emails.map((email) => (
            <EmailRow
              key={entityKey(email)}
              email={email}
              sentFolder={sentFolder}
              open={
                location.open !== undefined &&
                location.open.providerId === email.providerId &&
                location.open.ownerId === email.ownerId &&
                location.open.emailId === email.id
              }
              mixed={!location.mailboxKey}
              now={now}
              actions={actions}
              pickedEmails={pickedEmails}
              onOpenDraft={(draft) => void openDraft(draft)}
            />
          ))}
        </RowList>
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
          <PageHeader
            title={title}
            description={compact ? undefined : description}
            actions={
              location.search ? (
                <Button variant="outline" size="sm" onClick={() => location.setSearch('')}>
                  {t.list.clearSearch}
                </Button>
              ) : trash && emails.length > 0 && actions.canEmptyTrash(trash.mailbox) ? (
                <Button variant="outline" size="sm" onClick={() => setEmptying(true)}>
                  <TrashIcon />
                  {t.list.emptyTrash}
                </Button>
              ) : undefined
            }
          />
          {trash && (
            <EmptyTrashDialog
              mailbox={trash.mailbox}
              folder={trash.folder}
              open={emptying}
              onOpenChange={setEmptying}
            />
          )}
        </Stack>
      </div>
      {/* Its emails end past the assistant's composer, when one floats over the panels. */}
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
        count={pickedEmails.length}
        label={t.list.picked(pickedEmails.length)}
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
          {pickedTrashed ? t.actions.deleteForever : t.actions.trash}
        </Button>
      </SelectionBar>
    </div>
  );
}
