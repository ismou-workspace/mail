import type { ProviderCall, TypeProvider } from '@ismou-workspace/app-server';
import { appEndpoint, fillPath, type ProviderEntity } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  EmailListParamsSchema,
  EmailUpdateSchema,
  isEmptyMailSearch,
  MAILBOX_TYPE_ID,
  MailSendRequestSchema,
  mailSearchOf,
} from '@ismou-workspace/mail-contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import type { Logger } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { EmailRepository } from '../emails/email.repository';
import { attachmentOf, bodyOf } from '../emails/email-parsing';
import { viewOfRow } from '../emails/local-backend';
import type { SendingService } from '../emails/sending.service';
import type { UnsubscribeService } from '../emails/unsubscribe.service';
import { imapMailboxOf } from '../imap/imap-backend';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { OutboundService } from '../outbound/outbound.service';
import type { PreferencesService } from '../preferences/preferences.service';
import type { Backends } from './backends';
import { createEmailTools } from './email.tools';
import { fixedFolderRules } from './fixed-folders';
import type { EmailView, ListQuery } from './mail-backend';
import { reachMailbox } from './mailbox.providers';
import {
  draftOf,
  draftOfInput,
  isMultipart,
  jsonOf,
  parseOrRefuse,
  requireMethod,
} from './provider-input';

/** Types a browser shows inline safely: pictures without scripts. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export interface EmailProvidersOptions {
  appId: string;
  appUrl: string;
  mailboxes: MailboxService;
  emails: EmailRepository;
  backends: Backends;
  sending: () => SendingService;
  outbound: OutboundService;
  preferences: PreferencesService;
  unsubscriber: () => UnsubscribeService;
  changes?: MailChanges;
  logger?: Logger;
}

const contentDisposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', ...headers },
  });

/** The app's emails (hosted mailboxes', linked ones'), provided as `mail.email`. */
export function createEmailProviders({
  appId,
  appUrl,
  mailboxes,
  emails,
  backends,
  sending,
  outbound,
  preferences,
  unsubscriber,
  changes,
  logger,
}: EmailProvidersOptions): Record<string, TypeProvider> {
  function toEntity(view: EmailView, ownerId: string): ProviderEntity {
    return {
      id: view.id,
      parentId: view.mailboxId,
      url: appEndpoint(
        appUrl,
        fillPath(MAIL_PAGE_PATHS.email, { providerId: appId, ownerId, emailId: view.id }),
      ),
      createdAt: view.createdAt.toISOString(),
      updatedAt: view.updatedAt.toISOString(),
      data: view.data,
    };
  }

  /** The mailbox an email id lies in, as the call reaches it. */
  function mailboxOfEmail(call: ProviderCall, id: string): MailboxRow {
    const mailboxId = imapMailboxOf(id) ?? emails.find(id)?.mailboxId;
    const row = mailboxId ? mailboxes.find(mailboxId) : undefined;
    if (!row || row.ownerId !== call.ownerId)
      throw new HTTPException(404, { message: 'No such email.' });
    if (call.within) {
      const reached =
        (call.within.type === MAILBOX_TYPE_ID && call.within.id === row.id) ||
        (call.within.type === EMAIL_TYPE_ID && call.within.id === id);
      if (!reached) throw new HTTPException(404, { message: 'No such email.' });
    }
    return row;
  }

  async function readEmail(
    call: ProviderCall,
    id: string,
  ): Promise<{ mailbox: MailboxRow; view: EmailView }> {
    const mailbox = mailboxOfEmail(call, id);
    const view = await backends.of(mailbox).read(id);
    if (!view) throw new HTTPException(404, { message: 'No such email.' });
    return { mailbox, view };
  }

  async function rawOf(call: ProviderCall, id: string) {
    const mailbox = mailboxOfEmail(call, id);
    const raw = await backends.of(mailbox).raw(id);
    if (!raw) throw new HTTPException(404, { message: 'No such email.' });
    return { mailbox, raw };
  }

  const provider: TypeProvider = {
    async list(call, params) {
      const parsed = parseOrRefuse(EmailListParamsSchema, params);
      if (call.within?.type === EMAIL_TYPE_ID) {
        const { view } = await readEmail(call, call.within.id).catch(() => ({ view: undefined }));
        return view ? [toEntity(view, call.ownerId)] : [];
      }
      let rows = mailboxes.owned(call.ownerId);
      if (call.within) rows = rows.filter((row) => row.id === call.within?.id);
      if (parsed.mailbox) rows = rows.filter((row) => row.id === parsed.mailbox);
      if (parsed.visible) rows = rows.filter((row) => mailboxes.isVisible(row.id, call.actorId));
      const search = parsed.search ? mailSearchOf(parsed.search) : undefined;
      const query: ListQuery = {
        folder: parsed.folder,
        search: search && !isEmptyMailSearch(search) ? search : undefined,
        thread: parsed.thread,
        before: parsed.before ? new Date(parsed.before) : undefined,
        limit: parsed.limit,
        unread: parsed.unread === 'true',
        flagged: parsed.flagged === 'true',
        attachments: parsed.attachments === 'true',
        needsReply: parsed.needsReply === 'true',
        with: parsed.with,
        sending: parsed.sending === 'scheduled',
      };
      const hosted = rows.filter((row) => row.source === 'hosted');
      const linked = rows.filter((row) => row.source === 'imap');
      const views: EmailView[] = emails
        .list({ ...query, mailboxIds: hosted.map((row) => row.id) })
        .map(viewOfRow);
      for (const row of linked) {
        try {
          views.push(...(await backends.of(row).list(query)));
        } catch (error) {
          // One mailbox's server failing hides only its emails, unless it was the one asked for.
          if (linked.length === 1 && hosted.length === 0) throw error;
          logger?.warn({ err: error, mailboxId: row.id }, 'A linked mailbox could not be listed');
        }
      }
      const soonest = (view: EmailView) => view.data.sending?.at ?? '';
      return views
        .sort((left, right) =>
          query.sending
            ? soonest(left).localeCompare(soonest(right))
            : right.data.date.localeCompare(left.data.date),
        )
        .slice(0, parsed.limit)
        .map((view) => toEntity(view, call.ownerId));
    },

    async read(call, id) {
      return toEntity((await readEmail(call, id)).view, call.ownerId);
    },

    /** A draft, written in a mailbox (multipart: the draft and its files). */
    async create(call, parentId, input) {
      if (!parentId) throw new HTTPException(400, { message: 'A draft is written in a mailbox.' });
      const mailbox = reachMailbox(mailboxes, call, parentId);
      if (!isMultipart(input.contentType)) {
        throw new HTTPException(415, {
          message: 'A draft comes as a form: the draft and its files.',
        });
      }
      const { draft, files } = await draftOfInput(input);
      return toEntity(await sending().saveDraft(mailbox, draft, files), call.ownerId);
    },

    async update(call, id, { parentId, input }) {
      const mailbox = mailboxOfEmail(call, id);
      if (parentId !== undefined && parentId !== mailbox.id) {
        throw new HTTPException(400, { message: 'An email stays in its mailbox.' });
      }
      if (!input) return toEntity((await readEmail(call, id)).view, call.ownerId);
      if (isMultipart(input.contentType)) {
        const { draft, files } = await draftOfInput(input);
        return toEntity(await sending().saveDraft(mailbox, draft, files, id), call.ownerId);
      }
      const change = parseOrRefuse(EmailUpdateSchema, await input.json());
      const backend = backends.of(mailbox);
      if (change.folder !== undefined) {
        await fixedFolderRules(backend).move(id, change.folder);
      }
      // Its flags first: a move on a linked server gives it another id.
      let view = await backend.update(id, {
        seen: change.unread === undefined ? undefined : !change.unread,
        flagged: change.flagged,
      });
      if (!view) throw new HTTPException(404, { message: 'No such email.' });
      const moved = change.folder === undefined ? null : await backend.move(id, change.folder);
      if (moved) {
        view = moved.id === null ? undefined : await backend.read(moved.id);
        if (!view) {
          throw new HTTPException(502, {
            message: "The email moved, but its server doesn't say where to find it.",
          });
        }
      }
      // The route reports the email; its mailbox's counts changed with it.
      changes?.mailbox(mailbox);
      return toEntity(view, call.ownerId);
    },

    async delete(call, id) {
      const mailbox = mailboxOfEmail(call, id);
      await backends.of(mailbox).deleteForever(id);
      changes?.mailbox(mailbox);
    },

    async contains(call, ancestor, id) {
      if (ancestor.type !== MAILBOX_TYPE_ID) return false;
      try {
        return mailboxOfEmail({ ...call, within: undefined }, id).id === ancestor.id;
      } catch {
        return false;
      }
    },

    operations: {
      async [EMAIL_OPERATIONS.body](call, id, request) {
        requireMethod(request, 'GET');
        const { raw } = await rawOf(call, id);
        return json(await bodyOf(raw), { 'cache-control': 'private, no-store' });
      },

      async [EMAIL_OPERATIONS.attachment](call, id, request) {
        requireMethod(request, 'GET');
        const attachmentId = new URL(request.url).searchParams.get('id');
        if (!attachmentId) throw new HTTPException(400, { message: 'Which attachment: `?id=`.' });
        const mailbox = mailboxOfEmail(call, id);
        const backend = backends.of(mailbox);
        const content =
          'attachment' in backend && imapMailboxOf(id)
            ? await backend.attachment(id, attachmentId)
            : await backend
                .raw(id)
                .then((raw) => (raw ? attachmentOf(raw, attachmentId) : undefined));
        if (!content) throw new HTTPException(404, { message: 'No such attachment.' });
        const type = content.contentType.toLowerCase();
        const inline = INLINE_TYPES.has(type);
        return new Response(new Uint8Array(content.content), {
          headers: {
            'content-type': inline ? type : 'application/octet-stream',
            'content-disposition': contentDisposition(
              inline ? 'inline' : 'attachment',
              content.name,
            ),
            'content-length': String(content.content.length),
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
            'cache-control': 'private, max-age=3600',
          },
        });
      },

      async [EMAIL_OPERATIONS.raw](call, id, request) {
        requireMethod(request, 'GET');
        const { raw } = await rawOf(call, id);
        return new Response(new Uint8Array(raw), {
          headers: {
            'content-type': 'message/rfc822',
            'content-disposition': contentDisposition('attachment', 'email.eml'),
            'content-length': String(raw.length),
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, no-store',
          },
        });
      },

      async [EMAIL_OPERATIONS.save](call, id, request) {
        requireMethod(request, 'POST');
        const mailbox = mailboxOfEmail(call, id);
        const length = request.headers.get('content-length');
        const { draft, files } = await draftOf(
          () => request.formData(),
          length ? Number(length) : null,
        );
        return json((await sending().saveDraft(mailbox, draft, files, id)).data);
      },

      async [EMAIL_OPERATIONS.send](call, id, request) {
        requireMethod(request, 'POST');
        const mailbox = mailboxOfEmail(call, id);
        const { at } = parseOrRefuse(MailSendRequestSchema, await jsonOf(request));
        return json(sending().send(mailbox, id, call.actorId, at ? new Date(at) : null));
      },

      async [EMAIL_OPERATIONS.cancelSend](call, id, request) {
        requireMethod(request, 'POST');
        sending().cancelSend(mailboxOfEmail(call, id), id);
        return new Response(null, { status: 204 });
      },

      async [EMAIL_OPERATIONS.unsubscribe](call, id, request) {
        requireMethod(request, 'POST');
        const mailbox = mailboxOfEmail(call, id);
        return json(await unsubscriber().unsubscribe(mailbox, id, call.actorId));
      },

      async [EMAIL_OPERATIONS.retryDelivery](call, id, request) {
        requireMethod(request, 'POST');
        mailboxOfEmail(call, id);
        await outbound.retryEmail(id);
        return json(emails.find(id)?.delivery ?? null);
      },
    },
  };

  provider.tools = createEmailTools({
    mailboxes,
    backends,
    sending,
    unsubscriber,
    preferences,
    mailboxOfEmail,
    readEmail,
    toEntity,
    changes,
  });

  return { [EMAIL_TYPE_ID]: provider };
}
