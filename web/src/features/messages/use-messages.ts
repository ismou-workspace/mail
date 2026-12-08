import {
  callEntityOperationJson,
  deleteEntity,
  entityKey,
  entityOperationUrl,
  entityQueryKeys,
  entityTarget,
  invalidateEntities,
  listEntities,
  readEntity,
  updateEntity,
} from '@ismou-workspace/app-react';
import type { Entity, EntityList, ProviderFilter } from '@ismou-workspace/contracts';
import {
  EMAIL_LIST_PARAMS,
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  EmailSchema,
  type EmailUpdate,
  MAIL_LIST_DEFAULT,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  MailBodySchema,
  type MailBulkChange,
  MailBulkResultSchema,
} from '@ismou-workspace/mail-contracts';
import { fetchJson } from '@ismou-workspace/web-kit';
import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';

/** A message of any provider, as the core lists it. */
export type EmailEntity = Entity<Email>;

/** Names one message among every provider's: what its page's address holds. */
export interface MessageRef {
  providerId: string;
  ownerId: string;
  messageId: string;
}

/** What the list shows: a folder of one mailbox or of all, or what a search finds. */
export interface MessageScope {
  /** One mailbox; every mailbox when left out. */
  mailbox: MailboxEntity | undefined;
  /** A folder id of the mailbox, or a role (`inbox`). */
  folder: string;
  search: string;
}

type MessagePage = EntityList<Email>;

const listsKey = entityQueryKeys.lists(EMAIL_TYPE_ID);

function scopeKey({ mailbox, folder, search }: MessageScope) {
  return [...listsKey, 'mail', mailbox ? entityKey(mailbox) : null, folder, search] as const;
}

function listParams({ mailbox, folder, search }: MessageScope, before: string | undefined) {
  const params: Record<string, string> = {
    [EMAIL_LIST_PARAMS.limit]: String(MAIL_LIST_DEFAULT),
  };
  if (mailbox) params[EMAIL_LIST_PARAMS.mailbox] = mailbox.id;
  // A search looks in every folder but the trash and the spam.
  if (search) params[EMAIL_LIST_PARAMS.search] = search;
  else params[EMAIL_LIST_PARAMS.folder] = folder;
  if (before) params[EMAIL_LIST_PARAMS.before] = before;
  return params;
}

const byDate = (a: EmailEntity, b: EmailEntity) => b.data.date.localeCompare(a.data.date);

/**
 * Where the next page starts: among the providers that gave a whole page (others have nothing
 * older), the most recent of their oldest messages, so none of them skips any.
 */
export function nextPageBefore(page: Pick<MessagePage, 'entities'>): string | undefined {
  const byProvider = new Map<string, EmailEntity[]>();
  for (const entity of page.entities) {
    byProvider.set(entity.providerId, [...(byProvider.get(entity.providerId) ?? []), entity]);
  }
  let before: string | undefined;
  for (const messages of byProvider.values()) {
    if (messages.length < MAIL_LIST_DEFAULT) continue;
    const oldest = messages.reduce((min, message) =>
      message.data.date < min.data.date ? message : min,
    );
    if (before === undefined || oldest.data.date > before) before = oldest.data.date;
  }
  return before;
}

/** The pages' messages, each once, the newest first. */
export function mergePages(pages: readonly Pick<MessagePage, 'entities'>[]): EmailEntity[] {
  const seen = new Map<string, EmailEntity>();
  for (const page of pages) {
    for (const entity of page.entities) seen.set(entityKey(entity), entity);
  }
  return [...seen.values()].sort(byDate);
}

/** The messages of a scope, page after page as the list scrolls. */
export function useMessageList(scope: MessageScope) {
  const filter: ProviderFilter | undefined = scope.mailbox
    ? { only: [scope.mailbox.providerId] }
    : undefined;
  const query = useInfiniteQuery({
    queryKey: scopeKey(scope),
    queryFn: ({ pageParam, signal }) =>
      listEntities(
        EMAIL_TYPE_ID,
        EmailSchema,
        { filter, params: listParams(scope, pageParam) },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextPageBefore,
    placeholderData: keepPreviousData,
  });
  const messages = useMemo(() => mergePages(query.data?.pages ?? []), [query.data]);
  return { ...query, messages, providers: query.data?.pages[0]?.providers };
}

/** Every cached list of messages: changed before the refetch, so the screen is right at once. */
function updateCachedMessages(
  queryClient: QueryClient,
  update: (entity: EmailEntity) => EmailEntity | null,
) {
  queryClient.setQueriesData<InfiniteData<MessagePage, string | undefined>>(
    { queryKey: listsKey },
    (data) =>
      data?.pages
        ? {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              entities: page.entities.flatMap((entity) => update(entity) ?? []),
            })),
          }
        : data,
  );
}

/** After messages changed: their lists, and the mailboxes' folders and counts. */
function refresh(queryClient: QueryClient) {
  return Promise.all([
    invalidateEntities(queryClient, EMAIL_TYPE_ID, MAILBOX_TYPE_ID),
    queryClient.invalidateQueries({ queryKey: ['mail', 'folders'] }),
  ]);
}

/** One message of any provider: from a list on screen, else read from its provider. */
export function useMessage(ref: MessageRef) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['mail', 'message', ref.providerId, ref.ownerId, ref.messageId],
    queryFn: async ({ signal }) => {
      const key = entityKey({
        providerId: ref.providerId,
        ownerId: ref.ownerId,
        id: ref.messageId,
      });
      const cached = queryClient
        .getQueriesData<InfiniteData<MessagePage>>({ queryKey: listsKey })
        .flatMap(([, data]) => data?.pages?.flatMap((page) => page.entities) ?? [])
        .find((entity) => entityKey(entity) === key);
      if (cached) return cached;
      const { entity } = await readEntity(
        {
          type: EMAIL_TYPE_ID,
          providerId: ref.providerId,
          ownerId: ref.ownerId,
          id: ref.messageId,
          via: null,
        },
        EmailSchema,
        signal,
      );
      return entity;
    },
  });
}

/** A message's content: its HTML and its text. */
export function useMessageBody(message: EmailEntity | undefined) {
  return useQuery({
    queryKey: ['mail', 'body', message ? entityKey(message) : null],
    queryFn: ({ signal }) => fetchMessageBody(message as EmailEntity, signal),
    enabled: message !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const fetchMessageBody = (message: EmailEntity, signal: AbortSignal) =>
  fetchJson(entityOperationUrl(entityTarget(message), EMAIL_OPERATIONS.body), MailBodySchema, {
    signal,
  });

/** A message's body, as a query (fetched outside a component: a draft opened from a row). */
export const messageBodyQuery = (message: EmailEntity) => ({
  queryKey: ['mail', 'body', entityKey(message)],
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchMessageBody(message, signal),
  staleTime: Number.POSITIVE_INFINITY,
});

/** Where one of a message's attachments downloads (or shows, for an inline picture). */
export function attachmentUrl(message: EmailEntity, attachmentId: string): string {
  const url = entityOperationUrl(entityTarget(message), EMAIL_OPERATIONS.attachment);
  return `${url}${url.includes('?') ? '&' : '?'}id=${encodeURIComponent(attachmentId)}`;
}

/** The message as received or sent: an `.eml` file. */
export function rawUrl(message: EmailEntity): string {
  return entityOperationUrl(entityTarget(message), EMAIL_OPERATIONS.raw);
}

/** Marks or moves one message, on screen at once. */
export function useUpdateMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ message, change }: { message: EmailEntity; change: EmailUpdate }) =>
      updateEntity(entityTarget(message), { body: change }, EmailSchema),
    onMutate: ({ message, change }) => {
      const key = entityKey(message);
      const flags = { seen: change.seen, flagged: change.flagged };
      updateCachedMessages(queryClient, (entity) => {
        if (entityKey(entity) !== key) return entity;
        return {
          ...entity,
          data: {
            ...entity.data,
            seen: flags.seen ?? entity.data.seen,
            flagged: flags.flagged ?? entity.data.flagged,
          },
        };
      });
    },
    onSuccess: ({ entity }) => {
      queryClient.setQueryData(
        ['mail', 'message', entity.providerId, entity.ownerId, entity.id],
        entity,
      );
    },
    onSettled: () => refresh(queryClient),
  });
}

export interface BulkChange {
  mailbox: MailboxEntity;
  messages: readonly EmailEntity[];
  action: MailBulkChange['action'];
  folder?: string;
}

/** One change to many messages of one mailbox (trash, move, mark), gone from the list at once. */
export function useBulkChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ mailbox, messages, action, folder }: BulkChange) =>
      callEntityOperationJson(
        entityTarget(mailbox),
        MAILBOX_OPERATIONS.bulk,
        MailBulkResultSchema,
        {
          body: { ids: messages.map((message) => message.id), action, folder },
        },
      ),
    onMutate: ({ messages, action }) => {
      const keys = new Set(messages.map(entityKey));
      const leaves = action === 'move' || action === 'trash' || action === 'delete';
      updateCachedMessages(queryClient, (entity) => {
        if (!keys.has(entityKey(entity))) return entity;
        if (leaves) return null;
        const data = { ...entity.data };
        if (action === 'read' || action === 'unread') data.seen = action === 'read';
        if (action === 'flag' || action === 'unflag') data.flagged = action === 'flag';
        return { ...entity, data };
      });
    },
    onSettled: () => refresh(queryClient),
  });
}

/** Deletes a message for good (from the trash, or a draft given up). */
export function useDeleteMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (message: EmailEntity) => deleteEntity(entityTarget(message)),
    onMutate: (message) => {
      const key = entityKey(message);
      updateCachedMessages(queryClient, (entity) => (entityKey(entity) === key ? null : entity));
    },
    onSettled: () => refresh(queryClient),
  });
}

/** The account's messages changed elsewhere (sent, a draft saved): lists and counts again. */
export function useRefreshMail() {
  const queryClient = useQueryClient();
  return () => refresh(queryClient);
}
