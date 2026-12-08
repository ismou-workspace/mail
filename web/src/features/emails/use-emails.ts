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

/** An email of any provider, as the core lists it. */
export type EmailEntity = Entity<Email>;

/** Names one email among every provider's: what its page's address holds. */
export interface EmailRef {
  providerId: string;
  ownerId: string;
  emailId: string;
}

/** What the list shows: a folder of one mailbox or of all, or what a search finds. */
export interface EmailScope {
  /** One mailbox; every mailbox when left out. */
  mailbox: MailboxEntity | undefined;
  /** A folder id of the mailbox, or a role (`inbox`). */
  folder: string;
  search: string;
}

type EmailPage = EntityList<Email>;

const listsKey = entityQueryKeys.lists(EMAIL_TYPE_ID);

/** The keys of the queries over emails: under the emails' lists, fresh again as they change. */
export const emailQueryKeys = {
  /** Every list a scope shows, page after page. */
  scopes: [...listsKey, 'mail'] as const,
  scope: ({ mailbox, folder, search }: EmailScope) =>
    [...listsKey, 'mail', mailbox ? entityKey(mailbox) : null, folder, search] as const,
  email: (ref: EmailRef) =>
    [...listsKey, 'email', ref.providerId, ref.ownerId, ref.emailId] as const,
  /** An email's content (`entityKey`). */
  body: (key: string | null) => [...listsKey, 'body', key] as const,
  /** What the search palette finds. */
  palette: (search: string) => [...listsKey, 'palette', search] as const,
};

function listParams({ mailbox, folder, search }: EmailScope, before: string | undefined) {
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

/** The pages' emails, each once, the newest first. */
export function mergePages(pages: readonly Pick<EmailPage, 'entities'>[]): EmailEntity[] {
  const seen = new Map<string, EmailEntity>();
  for (const page of pages) {
    for (const entity of page.entities) seen.set(entityKey(entity), entity);
  }
  return [...seen.values()].sort(byDate);
}

/** The emails of a scope, page after page as the list scrolls. */
export function useEmailList(scope: EmailScope) {
  const filter: ProviderFilter | undefined = scope.mailbox
    ? { only: [scope.mailbox.providerId] }
    : undefined;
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
    getNextPageParam: nextPageBefore,
    placeholderData: keepPreviousData,
  });
  const emails = useMemo(() => mergePages(query.data?.pages ?? []), [query.data]);
  return { ...query, emails, providers: query.data?.pages[0]?.providers };
}

/** Every cached list of emails: changed before the refetch, so the screen is right at once. */
function updateCachedEmails(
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
function refresh(queryClient: QueryClient) {
  return invalidateEntities(queryClient, EMAIL_TYPE_ID, MAILBOX_TYPE_ID);
}

/** One email of any provider: from a list on screen, else read from its provider. */
export function useEmail(ref: EmailRef) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: emailQueryKeys.email(ref),
    queryFn: async ({ signal }) => {
      const key = entityKey({
        providerId: ref.providerId,
        ownerId: ref.ownerId,
        id: ref.emailId,
      });
      const cached = queryClient
        .getQueriesData<InfiniteData<EmailPage>>({ queryKey: emailQueryKeys.scopes })
        .flatMap(([, data]) => data?.pages?.flatMap((page) => page.entities) ?? [])
        .find((entity) => entityKey(entity) === key);
      if (cached) return cached;
      const { entity } = await readEntity(
        {
          type: EMAIL_TYPE_ID,
          providerId: ref.providerId,
          ownerId: ref.ownerId,
          id: ref.emailId,
          via: null,
        },
        EmailSchema,
        signal,
      );
      return entity;
    },
  });
}

/** An email's content: its HTML and its text. */
export function useEmailBody(email: EmailEntity | undefined) {
  return useQuery({
    queryKey: emailQueryKeys.body(email ? entityKey(email) : null),
    queryFn: ({ signal }) => fetchEmailBody(email as EmailEntity, signal),
    enabled: email !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

const fetchEmailBody = (email: EmailEntity, signal: AbortSignal) =>
  fetchJson(entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.body), MailBodySchema, {
    signal,
  });

/** An email's body, as a query (fetched outside a component: a draft opened from a row). */
export const emailBodyQuery = (email: EmailEntity) => ({
  queryKey: emailQueryKeys.body(entityKey(email)),
  queryFn: ({ signal }: { signal: AbortSignal }) => fetchEmailBody(email, signal),
  staleTime: Number.POSITIVE_INFINITY,
});

/** Where one of an email's attachments downloads (or shows, for an inline picture). */
export function attachmentUrl(email: EmailEntity, attachmentId: string): string {
  const url = entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.attachment);
  return `${url}${url.includes('?') ? '&' : '?'}id=${encodeURIComponent(attachmentId)}`;
}

/** The email as received or sent: an `.eml` file. */
export function rawUrl(email: EmailEntity): string {
  return entityOperationUrl(entityTarget(email), EMAIL_OPERATIONS.raw);
}

/** Marks or moves one email, on screen at once. */
export function useUpdateEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ email, change }: { email: EmailEntity; change: EmailUpdate }) =>
      updateEntity(entityTarget(email), { body: change }, EmailSchema),
    onMutate: ({ email, change }) => {
      const key = entityKey(email);
      const flags = { seen: change.seen, flagged: change.flagged };
      updateCachedEmails(queryClient, (entity) => {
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
        emailQueryKeys.email({
          providerId: entity.providerId,
          ownerId: entity.ownerId,
          emailId: entity.id,
        }),
        entity,
      );
    },
    onSettled: () => refresh(queryClient),
  });
}

export interface BulkChange {
  mailbox: MailboxEntity;
  emails: readonly EmailEntity[];
  action: MailBulkChange['action'];
  folder?: string;
}

/** One change to many emails of one mailbox (trash, move, mark), gone from the list at once. */
export function useBulkChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ mailbox, emails, action, folder }: BulkChange) =>
      callEntityOperationJson(
        entityTarget(mailbox),
        MAILBOX_OPERATIONS.bulk,
        MailBulkResultSchema,
        {
          body: { ids: emails.map((email) => email.id), action, folder },
        },
      ),
    onMutate: ({ emails, action }) => {
      const keys = new Set(emails.map(entityKey));
      const leaves = action === 'move' || action === 'trash' || action === 'delete';
      updateCachedEmails(queryClient, (entity) => {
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

/** Deletes an email for good (from the trash, or a draft given up). */
export function useDeleteEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (email: EmailEntity) => deleteEntity(entityTarget(email)),
    onMutate: (email) => {
      const key = entityKey(email);
      updateCachedEmails(queryClient, (entity) => (entityKey(entity) === key ? null : entity));
    },
    onSettled: () => refresh(queryClient),
  });
}

/** The account's emails changed elsewhere (sent, a draft saved): lists and counts again. */
export function useRefreshMail() {
  const queryClient = useQueryClient();
  return () => refresh(queryClient);
}
