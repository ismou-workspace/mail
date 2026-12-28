import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { CoreActivityClient } from '@ismou-workspace/app-server';
import {
  createTestAppSession,
  createTestCore,
  type ProviderTokenOptions,
} from '@ismou-workspace/app-server/testing';
import {
  type ActivityReport,
  APP_PROTOCOL_PATHS,
  type DelegablePermission,
  ENTITY_PARAMS,
  fillPath,
  type ProviderEntity,
} from '@ismou-workspace/contracts';
import {
  EMAIL_TYPE_ID,
  MAIL_DRAFT_PART,
  MAIL_FILE_PART,
  MAILBOX_TYPE_ID,
  type MailDraftInput,
} from '@ismou-workspace/mail-contracts';
import { createSecretBox, IN_MEMORY_DATABASE } from '@ismou-workspace/server-kit';
import { expect } from 'vitest';
import { openMailDatabase } from '../../src/database/mail-database';
import { createMailApp, type MailAppOptions, mailPlatformConfig } from '../../src/mail.app';
import { loadMailConfig } from '../../src/mail.config';
import type { MailDomain } from '../../src/modules/domains/domain.types';
import type { SmtpTarget } from '../../src/modules/outbound/smtp-client';
import { createMemoryEmailStore } from '../../src/modules/store/email-store';
import { createFakeDns } from './fake-dns';

export const PUBLIC_URL = 'http://localhost:4700';
export const CORE_URL = 'http://localhost:4000';

/** Account ids (the core's UUIDs) of the test accounts. */
export const ADA = '0a7d3c52-6f1e-4b8a-9c2d-1e4f5a6b7c8d';
export const GRACE = '5b9e1f37-2c4d-4e6f-8a1b-3c5d7e9f0a2b';

export const HOSTNAME = 'mail.example.org';
export const SERVER_IP = '203.0.113.10';
export const DOMAIN = 'example.org';

export const PROVIDED_MAILBOXES = fillPath(APP_PROTOCOL_PATHS.providedEntities, {
  type: MAILBOX_TYPE_ID,
});
export const PROVIDED_EMAILS = fillPath(APP_PROTOCOL_PATHS.providedEntities, {
  type: EMAIL_TYPE_ID,
});
export const providedEntity = (type: string, entityId: string) =>
  fillPath(APP_PROTOCOL_PATHS.providedEntity, { type, entityId });
export const providedOperation = (type: string, entityId: string, operation: string) =>
  fillPath(APP_PROTOCOL_PATHS.providedOperation, { type, entityId, operation });

export interface SentMail {
  target: SmtpTarget;
  envelope: { from: string; to: string[] };
  raw: Buffer;
}

type ProviderCallOptions = Omit<ProviderTokenOptions, 'permission'> & {
  permission?: ProviderTokenOptions['permission'];
  body?: unknown;
};

/** The mail app with a fake DNS, a store in memory and a recorded outside world. */
export async function createMailTest(
  overrides: Partial<MailAppOptions> = {},
  { routes }: { routes?: Parameters<typeof createTestCore>[0]['routes'] } = {},
) {
  const { database } = openMailDatabase({
    databasePath: IN_MEMORY_DATABASE,
    migrationsFolder: resolve(import.meta.dirname, '../../drizzle'),
  });
  const config = loadMailConfig({ PUBLIC_URL, CORE_URL, WEB_ROOT: 'missing-web-build' });
  const dns = createFakeDns();
  const store = createMemoryEmailStore();
  const activities: ActivityReport[] = [];
  const activity: CoreActivityClient = {
    record: async (report) => {
      activities.push(report);
    },
  };
  const sent: SentMail[] = [];
  /** What the next servers answer, by host (an address, or a relay's name). */
  const answers = new Map<
    string,
    (mail: SentMail) => {
      accepted: string[];
      rejected: { address: string; response: string; permanent: boolean }[];
    }
  >();
  const core = createTestCore({ coreUrl: CORE_URL, appId: 'mail', routes });
  /** How far ahead of the real time the app's clock stands (a test with its own clock moves it). */
  let ahead = 0;
  const mail = await createMailApp({
    database,
    config,
    secrets: createSecretBox(new Uint8Array(32).fill(7)),
    activity,
    fetch: core.fetch,
    dns: dns.resolver,
    store,
    listen: false,
    jobs: false,
    smtp: async (target, envelope, raw) => {
      const delivered = { target, envelope, raw };
      sent.push(delivered);
      const answer = answers.get(target.host);
      return answer ? answer(delivered) : { accepted: envelope.to, rejected: [] };
    },
    smtpCheck: async () => null,
    canConnect: async () => true,
    smtpGreeting: async () => `220 ${HOSTNAME} ESMTP Ismou Mail`,
    mtaStsPolicy: async () => ({ policy: { mode: 'none' }, status: 'not_found' }),
    now: () => new Date(Date.now() + ahead),
    ...overrides,
  });

  async function provider(
    method: string,
    path: string,
    { body, ...token }: ProviderCallOptions = { ownerId: ADA },
  ) {
    const type =
      path.includes(encodeURIComponent(EMAIL_TYPE_ID)) || path.includes(EMAIL_TYPE_ID)
        ? EMAIL_TYPE_ID
        : MAILBOX_TYPE_ID;
    const permission =
      token.permission ?? (`${type}:${method === 'GET' ? 'read' : 'write'}` as const);
    const headers = new Headers({
      authorization: `Bearer ${await core.providerToken({ ...token, permission })}`,
    });
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers.set('content-type', 'application/json');
      payload = JSON.stringify(body);
    }
    return mail.app.request(path, { method, headers, body: payload });
  }

  function signIn(
    accountId: string,
    {
      administrator = false,
      permissions,
    }: { administrator?: boolean; permissions?: DelegablePermission[] } = {},
  ) {
    const cookie = createTestAppSession({
      database,
      config: mailPlatformConfig(config),
      account: {
        id: accountId,
        email: `${accountId}@example.com`,
        name: accountId,
        avatar: { kind: 'generated', seed: randomUUID() },
      },
      permissions: permissions ?? [
        `${MAILBOX_TYPE_ID}:read`,
        `${MAILBOX_TYPE_ID}:write`,
        `${EMAIL_TYPE_ID}:read`,
      ],
      administrator,
    });
    return { cookie, origin: PUBLIC_URL };
  }

  function send(headers: Record<string, string>, method: string, path: string, body?: unknown) {
    return mail.app.request(path, {
      method,
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  /** The server named, its DNS pointing at it: what a domain's records check against. */
  async function configureServer(change: Record<string, unknown> = {}) {
    dns.setA(HOSTNAME, SERVER_IP);
    dns.setPtr(SERVER_IP, HOSTNAME);
    await mail.services.settings.update({
      hostname: HOSTNAME,
      relay: null,
      accountDomains: true,
      ...change,
    });
  }

  /** Publishes every record a domain asks for. */
  function publish(domain: MailDomain) {
    for (const record of domain.records) {
      if (!record.required || record.kind === 'reverse-dns') continue;
      if (record.type === 'MX') dns.setMx(record.name, record.value);
      if (record.type === 'TXT') dns.setTxt(record.name, record.value);
    }
  }

  /** A verified domain, set up as an administrator would. */
  async function verifiedDomain(
    name = DOMAIN,
    addressPolicy: 'administrators' | 'everyone' = 'administrators',
  ) {
    if (!mail.services.settings.get().hostname) await configureServer();
    const created = await mail.services.domains.create(
      { name, addressPolicy, platform: true },
      ADA,
    );
    publish(created);
    const checked = await mail.services.domains.check(created.id, ADA);
    expect(checked.status).toBe('verified');
    return checked;
  }

  /** A hosted mailbox of `ownerId`'s on a verified domain. */
  async function hostedMailbox(ownerId: string, address: string) {
    const domain = address.slice(address.indexOf('@') + 1);
    if (!mail.services.domains.findByName(domain)) await verifiedDomain(domain);
    return mail.services.mailboxes.createHosted(
      { ownerId, address, name: null, quotaBytes: null },
      ownerId,
    );
  }

  /** Lets the undo time pass: what was held leaves. */
  async function leave() {
    ahead += 31_000;
    await mail.services.sending.sendScheduled();
  }

  return {
    ...mail,
    leave,
    core,
    database,
    dns,
    store,
    activities,
    sent,
    answers,
    provider,
    signIn,
    send,
    configureServer,
    publish,
    verifiedDomain,
    hostedMailbox,
  };
}

export type MailTest = Awaited<ReturnType<typeof createMailTest>>;

export async function json<T>(response: Response | Promise<Response>): Promise<T> {
  return (await (await response).json()) as T;
}

/** A draft's multipart body. */
export function draftForm(draft: MailDraftInput, files: File[] = []): FormData {
  const form = new FormData();
  form.set(MAIL_DRAFT_PART, JSON.stringify(draft));
  for (const file of files) form.append(MAIL_FILE_PART, file);
  return form;
}

/** Writes a draft in a mailbox, through the provider. */
export async function writeDraft(
  test: MailTest,
  ownerId: string,
  mailboxId: string,
  draft: MailDraftInput,
  files: File[] = [],
) {
  const response = await test.provider(
    'POST',
    `${PROVIDED_EMAILS}?${ENTITY_PARAMS.parent}=${mailboxId}`,
    {
      ownerId,
      body: draftForm(draft, files),
    },
  );
  expect(response.status).toBe(201);
  return json<ProviderEntity>(response);
}

/** A mailbox of `ownerId`'s linked to a server elsewhere (`connectImap` answers for it). */
export function linkedMailbox(test: MailTest, ownerId: string, address = 'ada@linked.test') {
  return test.services.mailboxes.link(ownerId, {
    address,
    name: null,
    imap: { host: 'imap.linked.test', port: 993, security: 'tls' },
    smtp: { host: 'smtp.linked.test', port: 465, security: 'tls' },
    username: address,
    password: 'secret',
  });
}
