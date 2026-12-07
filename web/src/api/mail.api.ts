import { fillPath } from '@ismou-workspace/contracts';
import {
  MAIL_API_PATHS,
  MailCapabilitiesSchema,
  type MailDomainChange,
  type MailDomainCreation,
  MailDomainListSchema,
  MailDomainSchema,
  type MailHostedMailboxChange,
  type MailHostedMailboxCreation,
  MailHostedMailboxListSchema,
  MailHostedMailboxSchema,
  MailLinkDiscoverySchema,
  type MailLinkInput,
  MailLinkListSchema,
  MailLinkSchema,
  MailLinkTestSchema,
  type MailPreferencesInput,
  MailPreferencesSchema,
  MailQueueSchema,
  MailServerChecksSchema,
  type MailServerSettingsInput,
  MailServerSettingsSchema,
} from '@ismou-workspace/mail-contracts/api';
import { appPath, fetchJson, fetchNoContent } from '@ismou-workspace/web-kit';

/*
 * The mail app's own API: its server, domains, links and preferences. Mailboxes and messages go
 * through the core (`@ismou-workspace/app-react`).
 */

export function fetchCapabilities(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.capabilities, MailCapabilitiesSchema, { signal });
}

// Preferences ------------------------------------------------------------------------------------

export function fetchPreferences(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.preferences, MailPreferencesSchema, { signal });
}

export function savePreferences(input: MailPreferencesInput) {
  return fetchJson(MAIL_API_PATHS.preferences, MailPreferencesSchema, {
    method: 'PUT',
    body: input,
  });
}

/** A remote picture of a message, fetched by the mail server: the reader's address stays hidden. */
export function remoteImageUrl(url: string): string {
  return new URL(
    `${appPath(MAIL_API_PATHS.image)}?url=${encodeURIComponent(url)}`,
    window.location.origin,
  ).href;
}

// Links to outside mailboxes ---------------------------------------------------------------------

export function fetchLinks(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.links, MailLinkListSchema, { signal });
}

export function discoverLink(address: string) {
  return fetchJson(MAIL_API_PATHS.linkDiscovery, MailLinkDiscoverySchema, {
    method: 'POST',
    body: { address },
  });
}

export function testLink(input: MailLinkInput) {
  return fetchJson(MAIL_API_PATHS.linkTest, MailLinkTestSchema, { method: 'POST', body: input });
}

export function createLink(input: MailLinkInput) {
  return fetchJson(MAIL_API_PATHS.links, MailLinkSchema, { method: 'POST', body: input });
}

export function updateLink(linkId: string, input: MailLinkInput) {
  return fetchJson(fillPath(MAIL_API_PATHS.link, { linkId }), MailLinkSchema, {
    method: 'PUT',
    body: input,
  });
}

export function deleteLink(linkId: string) {
  return fetchNoContent(fillPath(MAIL_API_PATHS.link, { linkId }), { method: 'DELETE' });
}

// The mail server (administrators) ---------------------------------------------------------------

export function fetchServer(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.server, MailServerSettingsSchema, { signal });
}

export function saveServer(input: MailServerSettingsInput) {
  return fetchJson(MAIL_API_PATHS.server, MailServerSettingsSchema, { method: 'PUT', body: input });
}

export function checkServer() {
  return fetchJson(MAIL_API_PATHS.serverChecks, MailServerChecksSchema, { method: 'POST' });
}

// Domains ----------------------------------------------------------------------------------------

export function fetchDomains(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.domains, MailDomainListSchema, { signal });
}

export function createDomain(input: MailDomainCreation) {
  return fetchJson(MAIL_API_PATHS.domains, MailDomainSchema, { method: 'POST', body: input });
}

export function updateDomain(domainId: string, input: MailDomainChange) {
  return fetchJson(fillPath(MAIL_API_PATHS.domain, { domainId }), MailDomainSchema, {
    method: 'PATCH',
    body: input,
  });
}

export function deleteDomain(domainId: string) {
  return fetchNoContent(fillPath(MAIL_API_PATHS.domain, { domainId }), { method: 'DELETE' });
}

export function checkDomain(domainId: string) {
  return fetchJson(fillPath(MAIL_API_PATHS.domainCheck, { domainId }), MailDomainSchema, {
    method: 'POST',
  });
}

export function rotateDomainKey(domainId: string) {
  return fetchJson(fillPath(MAIL_API_PATHS.domainRotateKey, { domainId }), MailDomainSchema, {
    method: 'POST',
  });
}

// Hosted mailboxes -------------------------------------------------------------------------------

export function fetchHostedMailboxes(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.hostedMailboxes, MailHostedMailboxListSchema, { signal });
}

export function createHostedMailbox(input: MailHostedMailboxCreation) {
  return fetchJson(MAIL_API_PATHS.hostedMailboxes, MailHostedMailboxSchema, {
    method: 'POST',
    body: input,
  });
}

export function updateHostedMailbox(mailboxId: string, input: MailHostedMailboxChange) {
  return fetchJson(fillPath(MAIL_API_PATHS.hostedMailbox, { mailboxId }), MailHostedMailboxSchema, {
    method: 'PATCH',
    body: input,
  });
}

export function deleteHostedMailbox(mailboxId: string) {
  return fetchNoContent(fillPath(MAIL_API_PATHS.hostedMailbox, { mailboxId }), {
    method: 'DELETE',
  });
}

// Delivery queue ---------------------------------------------------------------------------------

export function fetchQueue(signal?: AbortSignal) {
  return fetchJson(MAIL_API_PATHS.queue, MailQueueSchema, { signal });
}

export function retryQueueItem(itemId: string) {
  return fetchNoContent(fillPath(MAIL_API_PATHS.queueItem, { itemId }), { method: 'POST' });
}

export function cancelQueueItem(itemId: string) {
  return fetchNoContent(fillPath(MAIL_API_PATHS.queueItem, { itemId }), { method: 'DELETE' });
}
