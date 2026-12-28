import {
  MAIL_API_PATHS,
  MailLimitsSchema,
  type MailPreferencesChange,
  MailPreferencesSchema,
} from '@ismou-workspace/mail-contracts/api';
import { fetchJson } from '@ismou-workspace/web-kit';

/*
 * The mail app's own API: what the reader needs of the preferences, and the pictures of emails.
 * Mailboxes and emails go through the core (`@ismou-workspace/app-react`).
 */

export function fetchPreferences(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.preferences, MailPreferencesSchema, { signal });
}

export function changePreferences(change: MailPreferencesChange) {
  return fetchJson(MAIL_API_PATHS.preferences, MailPreferencesSchema, {
    method: 'PATCH',
    body: change,
  });
}

/** A remote picture of an email, fetched by the mail server: the reader's address stays hidden. */
export function remoteImageUrl(url: string): string {
  return new URL(`${MAIL_API_PATHS.image}?url=${encodeURIComponent(url)}`, window.location.origin)
    .href;
}

export function fetchLimits(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.limits, MailLimitsSchema, { signal });
}
