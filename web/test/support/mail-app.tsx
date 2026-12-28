import { PlatformProvider, relayed } from '@ismou-workspace/app-react';
import { contactType } from '@ismou-workspace/contacts-contracts';
import {
  APP_PROTOCOL_PATHS,
  type AppSessionState,
  CORE_API_PATHS,
  DEFAULT_PREFERENCES,
  type DelegablePermission,
  type Entity,
  fillPath,
  type ProviderSummary,
} from '@ismou-workspace/contracts';
import { driveItemType } from '@ismou-workspace/drive-contracts';
import {
  type Email,
  EmailSchema,
  emailType,
  MAIL_MAX_EMAIL_BYTES,
  type Mailbox,
  MailboxSchema,
  type MailFolder,
  mailboxType,
  mailInvitationType,
} from '@ismou-workspace/mail-contracts';
import {
  DEFAULT_MAIL_PREFERENCES,
  MAIL_API_PATHS,
  type MailPreferences,
} from '@ismou-workspace/mail-contracts/api';
import { createQueryClient } from '@ismou-workspace/web-kit';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { appRoutes } from '../../src/app.router';
import type { EmailEntity } from '../../src/features/emails/use-emails';
import type { MailboxEntity } from '../../src/features/mailboxes/use-mailboxes';

/** The signed-in account of the tests, and another. */
export const ME = '1f0c6a52-8a39-4c43-9d55-0f6c1b0e2a11';
export const NADIA = '5b9e1f37-2c4d-4e6f-8a1b-3c5d7e9f0a2b';

const accounts = [
  { id: ME, email: 'ada@example.com', name: 'Ada', avatar: seed() },
  { id: NADIA, email: 'nadia@example.com', name: 'Nadia', avatar: seed() },
];

function seed() {
  return { kind: 'generated' as const, seed: crypto.randomUUID() };
}

export const ALL_PERMISSIONS: DelegablePermission[] = [
  'account:read',
  'directory:read',
  'mail.mailbox:read',
  'mail.mailbox:write',
  'mail.mailbox:send',
  'mail.mailbox:share',
  'mail.email:read',
  'mail.email:write',
  'mail.email:send',
  'contacts.contact:read',
  'contacts.contact:write',
  'drive.item:read',
  'drive.item:write',
  'drive.item:share',
  'mail.invitation:read',
  'mail.invitation:respond',
];

/** The type a fake provider provides, when it is not mail. */
const PROVIDED: Record<string, string> = { drive: 'drive.item', contacts: 'contacts.contact' };

export function provider(id: string, name: string, overrides: Partial<ProviderSummary> = {}) {
  return {
    id,
    name,
    url: `http://${id}.test/`,
    iconUrl: `http://${id}.test/icon.svg`,
    operations: [
      'list',
      'read',
      'create',
      'update',
      'delete',
      'folders',
      'create-folder',
      'update-folder',
      'delete-folder',
      'empty-folder',
      'bulk',
      'mark-read',
      'send',
      'visibility',
      'check',
      'body',
      'attachment',
      'raw',
      'cancel-send',
      'retry-delivery',
      'unsubscribe',
    ],
    available: true,
    consented: true,
    external: id !== 'mail',
    active: true,
    writable: true,
    ...overrides,
  } satisfies ProviderSummary;
}

const ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive'] as const;

export const roleFolders = (): MailFolder[] =>
  ROLES.map((role) => ({ id: role, name: role, role, parentId: null, unread: 0, total: 0 }));

export const folder = (name: string, id = name.toLowerCase(), parentId: string | null = null) => ({
  id,
  name,
  role: null,
  parentId,
  unread: 0,
  total: 0,
});

export function mailbox(
  data: Partial<Mailbox> = {},
  envelope: Partial<Omit<MailboxEntity, 'data'>> = {},
): MailboxEntity {
  const id = envelope.id ?? crypto.randomUUID();
  return {
    type: 'mail.mailbox',
    providerId: 'mail',
    ownerId: ME,
    id,
    parent: null,
    url: null,
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    access: { permissions: ['read', 'write', 'send', 'share'], via: null },
    place: null,
    ...envelope,
    data: MailboxSchema.parse({
      address: 'ada@example.com',
      name: 'Ada',
      source: 'hosted',
      capabilities: {
        manageFolders: true,
        deleteForever: true,
        send: true,
        scheduledSend: true,
        threads: true,
      },
      status: { state: 'ok', message: null },
      trashDays: 30,
      ...data,
    }),
  };
}

/** An email of a mailbox, received in its inbox unless told otherwise. */
export function email(
  box: MailboxEntity,
  data: Partial<Email> = {},
  envelope: Partial<Omit<EmailEntity, 'data'>> = {},
): EmailEntity {
  return {
    type: 'mail.email',
    providerId: box.providerId,
    ownerId: box.ownerId,
    id: crypto.randomUUID(),
    parent: null,
    url: null,
    createdAt: null,
    updatedAt: null,
    access: {
      permissions: box.access.permissions,
      via: box.access.via,
    },
    place: null,
    ...envelope,
    data: EmailSchema.parse({
      mailboxId: box.id,
      folders: ['inbox'],
      threadId: null,
      messageId: null,
      inReplyTo: null,
      subject: 'Hello',
      from: { address: 'grace@example.org', name: 'Grace' },
      to: [{ address: box.data.address, name: null }],
      date: new Date().toISOString(),
      snippet: '',
      size: null,
      unread: false,
      flagged: false,
      answered: false,
      draft: false,
      ...data,
    }),
  };
}

export interface SentRequest {
  method: string;
  path: string;
  search: URLSearchParams;
  body: unknown;
}

export interface MailAppOptions {
  mailboxes?: MailboxEntity[];
  emails?: EmailEntity[];
  /** Folders of each mailbox, by mailbox id; the fixed ones otherwise. */
  folders?: Record<string, MailFolder[]>;
  providers?: ProviderSummary[];
  /** Other types' entities, by type. */
  others?: Record<string, Entity[]>;
  preferences?: Partial<MailPreferences>;
  permissions?: DelegablePermission[];
  /** Email bodies, by email id. */
  bodies?: Record<string, { html: string | null; text: string | null }>;
  path?: string;
  compact?: boolean;
  /** Answers first: a failure, something slow. */
  intercept?: (request: SentRequest) => Response | Promise<Response> | undefined;
}

const session = (permissions: DelegablePermission[], compactRows: boolean): AppSessionState => ({
  status: 'authenticated',
  appId: 'mail',
  account: accounts[0] as (typeof accounts)[number],
  permissions,
  preferences: { ...DEFAULT_PREFERENCES, compactRows },
  administrator: false,
  coreUrl: 'http://core.test/',
});

export const json = (value: unknown, status = 200) => Response.json(value, { status });
const noContent = () => new Response(null, { status: 204 });
const notFound = () => json({ error: { message: 'Not found.' } }, 404);

const inFolder = (one: EmailEntity, folders: MailFolder[], wanted: string) => {
  const found = wanted.startsWith('name:')
    ? folders.find((item) => item.name.toLowerCase() === wanted.slice(5).toLowerCase())
    : folders.find((item) => item.id === wanted || item.role === wanted);
  return found !== undefined && one.data.folders.includes(found.id);
};

/**
 * The web client over a small in-memory platform: the core's entity API through the relay, and
 * the mail app's preferences. Writes change it, so refetches see them; every request is recorded.
 */
export function renderMailApp({
  mailboxes = [mailbox()],
  emails = [],
  folders = {},
  providers = [provider('mail', 'Mail')],
  others = {},
  preferences,
  permissions = ALL_PERMISSIONS,
  bodies = {},
  path = '/',
  compact = false,
  intercept,
}: MailAppOptions = {}) {
  const state = {
    mailboxes: [...mailboxes],
    emails: [...emails],
    folders: Object.fromEntries(
      mailboxes.map((box) => [box.id, folders[box.id] ?? roleFolders()]),
    ) as Record<string, MailFolder[]>,
    preferences: { ...DEFAULT_MAIL_PREFERENCES, ...preferences },
  };
  const sent: SentRequest[] = [];
  const entities = (type: string) => relayed(fillPath(CORE_API_PATHS.entities, { type }));
  const types = [mailboxType, emailType, mailInvitationType, contactType, driveItemType];
  const providerFor = (entity: Entity) => providers.find((one) => one.id === entity.providerId);

  function listEmails(search: URLSearchParams) {
    const wanted = search.get('folder');
    const listed = state.emails.filter((one) => {
      const box = state.folders[one.data.mailboxId] ?? [];
      const mailboxId = search.get('mailbox');
      const thread = search.get('thread');
      const text = search.get('search');
      const before = search.get('before');
      if (mailboxId && one.data.mailboxId !== mailboxId) return false;
      if (thread) return one.data.threadId === thread;
      if (search.get('sending')) return one.data.sending !== null;
      if (wanted && !inFolder(one, box, wanted)) return false;
      if (!wanted && (inFolder(one, box, 'trash') || inFolder(one, box, 'spam'))) return false;
      if (search.get('flagged') && !one.data.flagged) return false;
      if (search.get('unread') && !one.data.unread) return false;
      if (search.get('attachments') && !one.data.attachments.length) return false;
      if (search.get('needsReply') && !one.data.needsReply) return false;
      if (text && !one.data.subject.toLowerCase().includes(text.toLowerCase())) return false;
      return !before || one.data.date < before;
    });
    return listed
      .sort((a, b) => b.data.date.localeCompare(a.data.date))
      .slice(0, Number(search.get('limit') ?? 50));
  }

  function bulk(box: MailboxEntity, body: { ids: string[]; action: string; folder?: string }) {
    const listed = state.folders[box.id] ?? [];
    const idOf = (wanted: string) => {
      const found = listed.find((item) => item.id === wanted || item.role === wanted);
      if (found) return found.id;
      const name = wanted.replace(/^name:/, '');
      const named = listed.find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (named) return named.id;
      listed.push(folder(name));
      return listed.at(-1)?.id ?? name;
    };
    const done: { previousId: string; id: string | null; previousFolder: string }[] = [];
    for (const id of body.ids) {
      const found = state.emails.find((one) => one.id === id);
      if (!found) continue;
      const previousFolder = found.data.folders[0] ?? '';
      const { action } = body;
      let to: string | undefined;
      if (action === 'move') to = idOf(body.folder ?? 'inbox');
      else if (action === 'trash') to = idOf('trash');
      else if (action === 'restore') to = idOf(body.folder ?? 'inbox');
      if (to !== undefined) {
        if (to === previousFolder) continue;
        found.data = { ...found.data, folders: [to] };
      } else if (action === 'delete') {
        state.emails.splice(state.emails.indexOf(found), 1);
      } else if (action === 'read' || action === 'unread') {
        if (found.data.unread === (action === 'unread')) continue;
        found.data = { ...found.data, unread: action === 'unread' };
      } else {
        if (found.data.flagged === (action === 'flag')) continue;
        found.data = { ...found.data, flagged: action === 'flag' };
      }
      done.push({ previousId: id, id, previousFolder });
    }
    return json({ done, failed: [] });
  }

  function onMailbox(request: SentRequest, segments: string[]) {
    const [, , id, , operation] = segments;
    const box = state.mailboxes.find((one) => one.id === id);
    if (!box) return notFound();
    if (!operation) return json({ provider: providerFor(box), entity: box });
    const list = state.folders[box.id] ?? [];
    const body = request.body as Record<string, string> & { ids: string[]; action: string };
    switch (operation) {
      case 'folders':
        return json({ folders: list });
      case 'bulk':
        return bulk(box, body);
      case 'mark-read': {
        const marked = state.emails.filter(
          (one) => one.data.unread && inFolder(one, list, body.folder ?? 'inbox'),
        );
        for (const one of marked) one.data = { ...one.data, unread: false };
        return json({
          done: marked.map((one) => ({ previousId: one.id, id: one.id, previousFolder: 'inbox' })),
          failed: [],
        });
      }
      case 'empty-folder':
        state.emails = state.emails.filter(
          (one) => one.data.mailboxId !== box.id || !inFolder(one, list, body.folder ?? ''),
        );
        return noContent();
      case 'create-folder': {
        const created = folder(body.name ?? '');
        list.push(created);
        return json(created, 201);
      }
      case 'update-folder': {
        const found = list.find((item) => item.id === body.id);
        if (!found) return notFound();
        found.name = body.name ?? found.name;
        return json(found);
      }
      case 'delete-folder': {
        const found = list.find((item) => item.id === body.id);
        if (!found) return notFound();
        const moved = state.emails.filter((one) => one.data.folders.includes(found.id));
        for (const one of moved) one.data = { ...one.data, folders: ['trash'] };
        state.folders[box.id] = list.filter((item) => item !== found);
        return json({ folders: [{ path: found.name, emails: moved.map((one) => one.id) }] });
      }
      case 'visibility':
        box.data = {
          ...box.data,
          visible: Boolean((request.body as { visible: boolean }).visible),
        };
        return noContent();
      case 'check':
        return json({
          state: 'ok',
          newEmails: 0,
          message: null,
          checkedAt: new Date().toISOString(),
          triedAt: new Date().toISOString(),
        });
      default:
        return notFound();
    }
  }

  function onEmail(request: SentRequest, segments: string[]) {
    const [, , id, , operation] = segments;
    const at = state.emails.findIndex((one) => one.id === id);
    const found = state.emails[at];
    if (!found) return notFound();
    const { method } = request;
    if (operation === 'body') {
      return json(bodies[found.id] ?? { html: null, text: 'Some text.' });
    }
    if (operation === 'cancel-send') {
      found.data = { ...found.data, sending: null, draft: true, folders: ['drafts'] };
      return noContent();
    }
    if (operation === 'send') {
      const { at: when } = request.body as { at: string | null };
      const leaves = when ?? new Date(Date.now() + 8000).toISOString();
      found.data = {
        ...found.data,
        draft: false,
        sending: { state: when ? 'scheduled' : 'held', at: leaves },
      };
      return json({ id: found.id, state: when ? 'scheduled' : 'held', at: leaves });
    }
    if (operation === 'retry-delivery') {
      found.data = { ...found.data, delivery: null };
      return json(null);
    }
    if (operation === 'unsubscribe') {
      found.data = { ...found.data, unsubscribedAt: new Date().toISOString() };
      return json({ state: 'requested' });
    }
    if (operation) return new Response('bytes');
    if (method === 'PATCH') {
      const change = request.body as { unread?: boolean; flagged?: boolean; folder?: string };
      found.data = {
        ...found.data,
        ...(change.unread !== undefined && { unread: change.unread }),
        ...(change.flagged !== undefined && { flagged: change.flagged }),
        ...(change.folder !== undefined && { folders: [change.folder] }),
      };
    }
    if (method === 'DELETE') {
      state.emails.splice(at, 1);
      return noContent();
    }
    return json({ provider: providerFor(found), entity: found });
  }

  function answer(request: SentRequest): Response | Promise<Response> {
    const early = intercept?.(request);
    if (early) return early;
    const { method, path: asked, search } = request;
    if (asked === APP_PROTOCOL_PATHS.session) return json(session(permissions, compact));
    if (asked === relayed(CORE_API_PATHS.launcher)) {
      return json({
        entries: [],
        bar: { url: 'http://core.test/bar' },
        administers: false,
        opens: ['mailto'],
      });
    }
    if (asked === '/api/core/changes') {
      return new Response(new ReadableStream(), {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (asked === relayed(CORE_API_PATHS.usageSummary)) {
      return json({ usedBytes: 0, totalBytes: null });
    }
    if (asked.startsWith('/api/core/directory')) return json({ accounts });
    if (asked === relayed(CORE_API_PATHS.entityTypes)) return json({ types });
    if (asked === relayed(CORE_API_PATHS.entityProviders)) {
      return json({
        providers: providers.map((one) => ({
          type: PROVIDED[one.id] ?? 'mail.email',
          provider: one,
        })),
      });
    }
    if (asked.endsWith('/given-shares')) return json({ shares: [] });
    if (asked === entities('mail.mailbox')) return json({ providers, entities: state.mailboxes });
    if (asked === entities('mail.email') && method === 'GET') {
      return json({ providers, entities: listEmails(search) });
    }
    for (const [type, handler] of [
      ['mail.mailbox', onMailbox],
      ['mail.email', onEmail],
    ] as const) {
      if (asked.startsWith(`${entities(type)}/`)) {
        const segments = asked
          .slice(entities(type).length + 1)
          .split('/')
          .map(decodeURIComponent);
        return handler(request, segments);
      }
    }
    if (asked.startsWith('/api/core/entities/')) {
      const type = asked.split('/')[4] ?? '';
      return json({ providers: [provider(type, type)], entities: others[type] ?? [] });
    }
    if (asked === MAIL_API_PATHS.limits) return json({ maxEmailBytes: MAIL_MAX_EMAIL_BYTES });
    if (asked === MAIL_API_PATHS.preferences) {
      if (method === 'PATCH') {
        for (const [key, change] of Object.entries(
          request.body as Record<string, { add?: string; remove?: string }>,
        )) {
          const list = key as 'imageSenders' | 'blockedSenders';
          const rest = state.preferences[list].filter((one) => one !== change.remove);
          state.preferences = {
            ...state.preferences,
            [list]: change.add ? [...rest, change.add] : rest,
          };
        }
      }
      return json(state.preferences);
    }
    throw new Error(`Unexpected request: ${method} ${asked}`);
  }

  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input), 'http://web.test');
      const body =
        init?.body instanceof FormData
          ? init.body
          : typeof init?.body === 'string'
            ? (JSON.parse(init.body) as unknown)
            : undefined;
      const request = {
        method: init?.method ?? 'GET',
        path: url.pathname,
        search: url.searchParams,
        body,
      };
      sent.push(request);
      return answer(request);
    }),
  );

  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const queryClient = createQueryClient();
  render(
    <QueryClientProvider client={queryClient}>
      <PlatformProvider>
        <RouterProvider router={router} />
      </PlatformProvider>
    </QueryClientProvider>,
  );

  /** The requests made with `method`, to paths holding `part`. */
  const requests = (method: string, part = '') =>
    sent.filter((one) => one.method === method && one.path.includes(part));

  return { router, state, requests, queryClient };
}
