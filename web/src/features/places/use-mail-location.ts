import { useCallback, useMemo } from 'react';
import { matchPath, useLocation, useNavigate, useSearchParams } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../../app.paths';
import { type Place, pathOfPlace, placeOfPath } from './places';

/** Names one email among every provider's: what its page's address holds. */
export interface EmailRef {
  providerId: string;
  ownerId: string;
  emailId: string;
}

export const LIST_FILTERS = ['unread', 'attachments', 'reply'] as const;

export type ListFilter = (typeof LIST_FILTERS)[number];

const isFilter = (value: string): value is ListFilter =>
  (LIST_FILTERS as readonly string[]).includes(value);

const INBOX: Place = { id: 'inbox' };

export interface MailLocation {
  place: Place;
  /** The email open, `undefined` for a list alone. */
  email: EmailRef | undefined;
  /** `entityKey` of the one mailbox shown; `null`: every mailbox. */
  mailboxKey: string | null;
  only: readonly ListFilter[];
  /** What `/search` looks for. */
  search: string;
}

/** Everything an address says: the list, the email beside it, what narrows the list. */
export function mailLocationOf(pathname: string, params: URLSearchParams): MailLocation {
  const match = matchPath(MAIL_WEB_PATHS.email, pathname);
  const { providerId, ownerId, emailId } = match?.params ?? {};
  const email = providerId && ownerId && emailId ? { providerId, ownerId, emailId } : undefined;
  const listed = email ? (params.get(MAIL_WEB_PARAMS.in) ?? MAIL_WEB_PATHS.inbox) : pathname;
  const place = placeOfPath(listed) ?? INBOX;
  return {
    place,
    email,
    mailboxKey: params.get(MAIL_WEB_PARAMS.mailbox),
    only: (params.get(MAIL_WEB_PARAMS.only) ?? '').split(',').filter(isFilter),
    search: place.id === 'search' ? (params.get(MAIL_WEB_PARAMS.search)?.trim() ?? '') : '',
  };
}

/** What narrows a list, kept from one address to the next. */
export interface ListQuery {
  mailboxKey?: string | null;
  only?: readonly ListFilter[];
  search?: string;
}

function queryOf({ mailboxKey, only = [], search }: ListQuery, place: Place) {
  const params = new URLSearchParams();
  if (mailboxKey) params.set(MAIL_WEB_PARAMS.mailbox, mailboxKey);
  if (only.length > 0) params.set(MAIL_WEB_PARAMS.only, only.join(','));
  if (place.id === 'search' && search) params.set(MAIL_WEB_PARAMS.search, search);
  return params;
}

const withQuery = (path: string, params: URLSearchParams) =>
  params.size > 0 ? `${path}?${params}` : path;

export function listAddress(place: Place, query: ListQuery = {}): string {
  return withQuery(pathOfPlace(place), queryOf(query, place));
}

export function emailAddress(ref: EmailRef, place: Place, query: ListQuery = {}): string {
  const params = queryOf(query, place);
  if (place.id !== 'inbox') params.set(MAIL_WEB_PARAMS.in, pathOfPlace(place));
  const path = MAIL_WEB_PATHS.email
    .replace(':providerId', encodeURIComponent(ref.providerId))
    .replace(':ownerId', encodeURIComponent(ref.ownerId))
    .replace(':emailId', encodeURIComponent(ref.emailId));
  return withQuery(path, params);
}

export function useMailLocation() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useMemo(() => mailLocationOf(pathname, params), [pathname, params]);
  const { place, mailboxKey, only, search } = location;

  /** Goes to a list, keeping what narrows this one. */
  const show = useCallback(
    (next: Place, query: ListQuery = {}, options?: { replace?: boolean }) =>
      void navigate(listAddress(next, { mailboxKey, only, search, ...query }), options),
    [navigate, mailboxKey, only, search],
  );
  const open = useCallback(
    (ref: EmailRef, options?: { replace?: boolean }) =>
      void navigate(emailAddress(ref, place, { mailboxKey, only, search }), options),
    [navigate, place, mailboxKey, only, search],
  );
  const close = useCallback(
    (options?: { replace?: boolean }) => show(place, {}, options),
    [show, place],
  );

  return { ...location, show, open, close };
}
