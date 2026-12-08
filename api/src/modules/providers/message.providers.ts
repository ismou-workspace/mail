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
import { imapMailboxOf } from '../imap/imap-backend';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import { viewOfRow } from '../messages/local-backend';
import type { MessageRepository } from '../messages/message.repository';
import { attachmentOf, bodyOf } from '../messages/message-parsing';
import type { SendingService } from '../messages/sending.service';
import type { Backends } from './backends';
import { fixedFolderRules } from './fixed-folders';
import type { ListQuery, MessageView } from './mail-backend';
import { reachMailbox } from './mailbox.providers';
import { draftOfInput, isMultipart, jsonOf, parseOrRefuse, requireMethod } from './provider-input';

/** Types a browser shows inline safely: pictures without scripts. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export interface MessageProvidersOptions {
  appId: string;
  appUrl: string;
  mailboxes: MailboxService;
  messages: MessageRepository;
  backends: Backends;
  sending: () => SendingService;
  logger?: Logger;
}

const contentDisposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** The app's messages (hosted mailboxes', linked ones'), provided as `mail.email`. */
export function createMessageProviders({
  appId,
  appUrl,
  mailboxes,
  messages,
  backends,
  sending,
  logger,
}: MessageProvidersOptions): Record<string, TypeProvider> {
  function toEntity(view: MessageView, ownerId: string): ProviderEntity {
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

  /** The mailbox a message id lies in, as the call reaches it. */
  function mailboxOfMessage(call: ProviderCall, id: string): MailboxRow {
    const mailboxId = imapMailboxOf(id) ?? messages.find(id)?.mailboxId;
    const row = mailboxId ? mailboxes.find(mailboxId) : undefined;
    if (!row || row.ownerId !== call.ownerId)
      throw new HTTPException(404, { message: 'No such message.' });
    if (call.within) {
      const reached =
        (call.within.type === MAILBOX_TYPE_ID && call.within.id === row.id) ||
        (call.within.type === EMAIL_TYPE_ID && call.within.id === id);
      if (!reached) throw new HTTPException(404, { message: 'No such message.' });
    }
    return row;
  }

  async function readMessage(
    call: ProviderCall,
    id: string,
  ): Promise<{ mailbox: MailboxRow; view: MessageView }> {
    const mailbox = mailboxOfMessage(call, id);
    const view = await backends.of(mailbox).read(id);
    if (!view) throw new HTTPException(404, { message: 'No such message.' });
    return { mailbox, view };
  }

  async function rawOf(call: ProviderCall, id: string) {
    const mailbox = mailboxOfMessage(call, id);
    const raw = await backends.of(mailbox).raw(id);
    if (!raw) throw new HTTPException(404, { message: 'No such message.' });
    return { mailbox, raw };
  }

  const provider: TypeProvider = {
    async list(call, params) {
      const parsed = parseOrRefuse(EmailListParamsSchema, params);
      if (call.within?.type === EMAIL_TYPE_ID) {
        const { view } = await readMessage(call, call.within.id).catch(() => ({ view: undefined }));
        return view ? [toEntity(view, call.ownerId)] : [];
      }
      let rows = mailboxes.owned(call.ownerId);
      if (call.within) rows = rows.filter((row) => row.id === call.within?.id);
      if (parsed.mailbox) rows = rows.filter((row) => row.id === parsed.mailbox);
      const search = parsed.search ? mailSearchOf(parsed.search) : undefined;
      const query: ListQuery = {
        folder: parsed.folder,
        search: search && !isEmptyMailSearch(search) ? search : undefined,
        thread: parsed.thread,
        before: parsed.before ? new Date(parsed.before) : undefined,
        limit: parsed.limit,
        unread: parsed.unread === 'true',
        flagged: parsed.flagged === 'true',
      };
      const hosted = rows.filter((row) => row.source === 'hosted');
      const linked = rows.filter((row) => row.source === 'imap');
      const views: MessageView[] = messages
        .list({ ...query, mailboxIds: hosted.map((row) => row.id) })
        .map(viewOfRow);
      for (const row of linked) {
        try {
          views.push(...(await backends.of(row).list(query)));
        } catch (error) {
          // One mailbox's server failing hides only its messages, unless it was the one asked for.
          if (linked.length === 1 && hosted.length === 0) throw error;
          logger?.warn({ err: error, mailboxId: row.id }, 'A linked mailbox could not be listed');
        }
      }
      return views
        .sort((left, right) => right.data.date.localeCompare(left.data.date))
        .slice(0, parsed.limit)
        .map((view) => toEntity(view, call.ownerId));
    },

    async read(call, id) {
      return toEntity((await readMessage(call, id)).view, call.ownerId);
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
      const mailbox = mailboxOfMessage(call, id);
      if (parentId !== undefined && parentId !== mailbox.id) {
        throw new HTTPException(400, { message: 'A message stays in its mailbox.' });
      }
      if (!input) return toEntity((await readMessage(call, id)).view, call.ownerId);
      if (isMultipart(input.contentType)) {
        const { draft, files } = await draftOfInput(input);
        return toEntity(await sending().saveDraft(mailbox, draft, files, id), call.ownerId);
      }
      const change = parseOrRefuse(EmailUpdateSchema, await input.json());
      if (change.addFolders?.length || change.removeFolders?.length) {
        throw new HTTPException(400, { message: 'A message lies in one folder: move it.' });
      }
      if (change.folder !== undefined) {
        await fixedFolderRules(backends.of(mailbox)).move(id, change.folder);
      }
      const view = await backends.of(mailbox).update(id, {
        seen: change.seen,
        flagged: change.flagged,
        folder: change.folder,
      });
      if (!view) throw new HTTPException(404, { message: 'No such message.' });
      return toEntity(view, call.ownerId);
    },

    async delete(call, id) {
      await backends.of(mailboxOfMessage(call, id)).deleteForever(id);
    },

    async contains(call, ancestor, id) {
      if (ancestor.type !== MAILBOX_TYPE_ID) return false;
      try {
        return mailboxOfMessage({ ...call, within: undefined }, id).id === ancestor.id;
      } catch {
        return false;
      }
    },

    operations: {
      async [EMAIL_OPERATIONS.body](call, id, request) {
        requireMethod(request, 'GET');
        const { raw } = await rawOf(call, id);
        return new Response(JSON.stringify(await bodyOf(raw)), {
          headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
        });
      },

      async [EMAIL_OPERATIONS.attachment](call, id, request) {
        requireMethod(request, 'GET');
        const attachmentId = new URL(request.url).searchParams.get('id');
        if (!attachmentId) throw new HTTPException(400, { message: 'Which attachment: `?id=`.' });
        const mailbox = mailboxOfMessage(call, id);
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
            'content-disposition': contentDisposition('attachment', 'message.eml'),
            'content-length': String(raw.length),
            'x-content-type-options': 'nosniff',
            'cache-control': 'private, no-store',
          },
        });
      },

      async [EMAIL_OPERATIONS.send](call, id, request) {
        requireMethod(request, 'POST');
        const mailbox = mailboxOfMessage(call, id);
        const { at } = parseOrRefuse(MailSendRequestSchema, await jsonOf(request));
        const result = await sending().send(mailbox, id, call.actorId, at ? new Date(at) : null);
        return new Response(JSON.stringify(result), {
          headers: { 'content-type': 'application/json' },
        });
      },
    },
  };

  return { [EMAIL_TYPE_ID]: provider };
}
