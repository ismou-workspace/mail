import {
  entityKey,
  entityOperationUrl,
  entityQueryKeys,
  entityTarget,
  invalidateEntities,
  listEntities,
  readEntity,
} from '@ismou-workspace/app-react';
import type { Entity, EntityList, ProviderFilter } from '@ismou-workspace/contracts';
import {
  EMAIL_LIST_PARAMS,
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  EmailSchema,
  MAIL_LIST_DEFAULT,
  MAILBOX_TYPE_ID,
  MailBodySchema,
} from '@ismou-workspace/mail-contracts';
import { fetchJson } from '@ismou-workspace/web-kit';
import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import type { Place } from '../places/places';
import type { EmailRef, ListFilter } from '../places/use-mail-location';

/** An email of any provider, as the core lists it. */
export type EmailEntity = Entity<Email>;

/** What a list shows. */
export interface EmailScope {
  /** One mailbox; every mailbox when left out. */
  mailbox: MailboxEntity | undefined;
  place: Place;
  only: readonly ListFilter[];
  search: string;
}

type EmailPage = EntityList<Email>;

const listsKey = entityQueryKeys.lists(EMAIL_TYPE_ID);

/** The keys of the queries over emails: under the emails' lists, fresh again as they change. */
export const emailQueryKeys = {
  /** Every list a scope shows, page after page. */
  scopes: [...listsKey, 'mail'] as const,
  scope: ({ mailbox, place, only, search }: EmailScope) =>
    [...listsKey, 'mail', mailbox ? entityKey(mailbox) : null, place, only, search] as const,
  email: (ref: EmailRef) =>
    [...listsKey, 'email', ref.providerId, ref.ownerId, ref.emailId] as const,
  /** An email's content (`entityKey`). */
  body: (key: string | null) => [...listsKey, 'body', key] as const,
  thread: (mailboxKey: string, threadId: string) =>
    [...listsKey, 'thread', mailboxKey, threadId] as const,
};

const FILTER_PARAMS: Record<ListFilter, string> = {
  unread: EMAIL_LIST_PARAMS.unread,
  attachments: EMAIL_LIST_PARAMS.attachments,
  reply: EMAIL_LIST_PARAMS.needsReply,
};

export function listParams(
  { mailbox, place, only, search }: EmailScope,
  before: string | undefined,
): Record<string, string> {
  const params: Record<string, string> = {
    [EMAIL_LIST_PARAMS.limit]: String(MAIL_LIST_DEFAULT),
  };
  if (mailbox) params[EMAIL_LIST_PARAMS.mailbox] = mailbox.id;
  switch (place.id) {
    case 'search':
      // A search looks in every folder but the trash and the spam.
      params[EMAIL_LIST_PARAMS.search] = search;
      break;
    case 'starred':
      params[EMAIL_LIST_PARAMS.flagged] = 'true';
      break;
    case 'scheduled':
      params[EMAIL_LIST_PARAMS.sending] = 'scheduled';
      break;
    case 'folder':
      params[EMAIL_LIST_PARAMS.folder] = `name:${place.path}`;
      break;
    default:
      params[EMAIL_LIST_PARAMS.folder] = place.id;
      if (place.id === 'inbox' && !mailbox) params[EMAIL_LIST_PARAMS.visible] = 'true';
  }
  for (const filter of only) params[FILTER_PARAMS[filter]] = 'true';
  if (before) params[EMAIL_LIST_PARAMS.before] = before;
  return params;
}

/**
 * Where the next page starts: among the providers that gave a whole page (others have nothing
 * older), the most recent of their oldest emails, so none of them skips any.
 */
export function nextPageBefore(page: Pick<EmailPage, 'entities'>): string | undefined {
  const byProvider = new Map<string, EmailEntity[]>();
  for (const entity of page.entities) {
    byProvider.set(entity.providerId, [...(byProvider.get(entity.providerId) ?? []), entity]);
  }
  let before: string | undefined;
  for (const emails of byProvider.values()) {
    if (emails.length < MAIL_LIST_DEFAULT) continue;
    const oldest = emails.reduce((min, email) => (email.data.date < min.data.date ? email : min));
    if (before === undefined || oldest.data.date > before) before = oldest.data.date;
  }
  return before;
}

/** The pages' emails, each once: the newest first, those scheduled the soonest first. */
export function mergePages(
  pages: readonly Pick<EmailPage, 'entities'>[],
  scheduled = false,
): EmailEntity[] {
  const seen = new Map<string, EmailEntity>();
  for (const page of pages) {
    for (const entity of page.entities) seen.set(entityKey(entity), entity);
  }
  const at = (email: EmailEntity) => Date.parse(email.data.sending?.at ?? email.data.date);
  return [...seen.values()].sort((a, b) => (scheduled ? at(a) - at(b) : at(b) - at(a)));
}

const NO_EMAILS: EmailEntity[] = [];

/** The emails of a scope, page after page as the list scrolls. */
export function useEmailList(scope: EmailScope, enabled = true) {
  const filter: ProviderFilter | undefined = scope.mailbox
    ? { only: [scope.mailbox.providerId] }
    : undefined;
  const scheduled = scope.place.id === 'scheduled';
  const query = useInfiniteQuery({
    queryKey: emailQueryKeys.scope(scope),
    queryFn: ({ pageParam, signal }) =>
      listEntities(
        EMAIL_TYPE_ID,
        EmailSchema,
        { filter, params: listParams(scope, pageParam) },
        signal,
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => (scheduled ? undefined : nextPageBefore(page)),
    placeholderData: keepPreviousData,
    enabled,
  });
  const emails = useMemo(
    () => (query.data ? mergePages(query.data.pages, scheduled) : NO_EMAILS),
    [query.data, scheduled],
  );
  return {
    emails,
    providers: query.data?.pages[0]?.providers,
    isPending: query.isPending,
    failed: query.isError && !query.data,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
  };
}

export type EmailList = ReturnType<typeof useEmailList>;

/** Every cached list of emails: changed before the refetch, so the screen is right at once. */
export function updateCachedEmails(
  queryClient: QueryClient,
  update: (entity: EmailEntity) => EmailEntity | null,
) {
  queryClient.setQueriesData<InfiniteData<EmailPage, string | undefined>>(
    { queryKey: emailQueryKeys.scopes },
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

/** After emails changed: their lists, and the mailboxes with their folders and counts. */
export function refreshMail(queryClient: QueryClient) {
  return invalidateEntities(queryClient, EMAIL_TYPE_ID, MAILBOX_TYPE_ID);
}

const cachedEmail = (queryClient: QueryClient, ref: EmailRef) => {
  const key = entityKey({ providerId: ref.providerId, ownerId: ref.ownerId, id: ref.emailId });
  return queryClient
    .getQueriesData<InfiniteData<EmailPage>>({ queryKey: emailQueryKeys.scopes })
    .flatMap(([, data]) => data?.pages?.flatMap((page) => page.entities) ?? [])
    .find((entity) => entityKey(entity) === key);
};

/** One email of any provider: the one a list shows, kept fresh by its own reading. */
export function useEmail(ref: EmailRef | undefined) {
  const queryClient = useQueryClient();
  const listed = ref && cachedEmail(queryClient, ref);
  const query = useQuery({
    queryKey: emailQueryKeys.email(ref ?? { providerId: '', ownerId: '', emailId: '' }),
    queryFn: async ({ signal }) => {
      const { providerId, ownerId, emailId } = ref as EmailRef;
      const { entity } = await readEntity(
        { type: EMAIL_TYPE_ID, providerId, ownerId, id: emailId, via: null },
        EmailSchema,
        signal,
      );
      return entity;
    },
    enabled: ref !== undefined,
    retry: false,
    ...(listed && { placeholderData: listed }),
  });
  return {
    email: ref ? query.data : undefined,
    /** Moved, deleted, or out of reach. */
    missing: ref !== undefined && query.isError,
    isPending: ref !== undefined && query.isPending,
  };
}

const fetchEmailBody = (email: EmailEntity, signal: AbortSignal) =>
  fetchJson(entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.body), MailBodySchema, {
    signal,
  });

/** An email's body, as a query (fetched outside a component: a draft opened from a row). */
export const emailBodyQuery = (email: EmailEntity) => ({
  queryKey: emailQueryKeys.body(entityKey(email)),
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchEmailBody(email, signal),
  // A draft changes; a received email doesn't.
  staleTime: email.data.draft ? 0 : Number.POSITIVE_INFINITY,
});

/** An email's content: its HTML and its text. */
export function useEmailBody(email: EmailEntity) {
  return useQuery(emailBodyQuery(email));
}

/** Where one of an email's attachments downloads (or shows, for an inline picture). */
export function attachmentUrl(email: EmailEntity, attachmentId: string): string {
  const url = entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.attachment);
  return `${url}${url.includes('?') ? '&' : '?'}id=${encodeURIComponent(attachmentId)}`;
}

/** The email as received or sent: an `.eml` file. */
export function rawUrl(email: EmailEntity): string {
  return entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.raw);
}
