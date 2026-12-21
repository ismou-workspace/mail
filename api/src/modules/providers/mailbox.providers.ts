import type { ProviderCall, TypeProvider } from '@ismou-workspace/app-server';
import { appEndpoint, fillPath, type ProviderEntity } from '@ismou-workspace/contracts';
import {
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  MailBulkChangeSchema,
  type MailBulkResult,
  type Mailbox,
  MailboxInputSchema,
  MailboxUpdateSchema,
  MailEmptyFolderSchema,
  MailFolderChangeSchema,
  MailFolderCreationSchema,
  MailFolderRefSchema,
  MailSendMessageInputSchema,
  MailWriteInputSchema,
} from '@ismou-workspace/mail-contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { DomainService } from '../domains/domain.service';
import { draftOfWords } from '../emails/plain-text';
import type { SendingService } from '../emails/sending.service';
import { domainOf, type MailboxRow, type MailboxService } from '../mailboxes/mailbox.service';
import type { Backends } from './backends';
import { fixedFolderRules } from './fixed-folders';
import { draftOf, jsonOf, parseOrRefuse, requireMethod } from './provider-input';

export interface MailboxProvidersOptions {
  appId: string;
  appUrl: string;
  mailboxes: MailboxService;
  domains: DomainService;
  backends: Backends;
  sending: () => SendingService;
  changes?: MailChanges;
}

/** The mailbox a call reaches: the owner's, and the shared one only when acting through a share. */
export function reachMailbox(
  mailboxes: MailboxService,
  call: ProviderCall,
  mailboxId: string,
): MailboxRow {
  const row = mailboxes.find(mailboxId);
  if (!row || row.ownerId !== call.ownerId)
    throw new HTTPException(404, { message: 'No such mailbox.' });
  if (call.within && !(call.within.type === MAILBOX_TYPE_ID && call.within.id === mailboxId)) {
    throw new HTTPException(404, { message: 'No such mailbox.' });
  }
  return row;
}

/** The app's mailboxes (hosted and linked), provided as `mail.mailbox`. */
export function createMailboxProviders({
  appId,
  appUrl,
  mailboxes,
  domains,
  backends,
  sending,
  changes,
}: MailboxProvidersOptions): Record<string, TypeProvider> {
  async function toEntity(row: MailboxRow): Promise<ProviderEntity> {
    const hosted = row.source === 'hosted';
    const canSend = hosted ? domains.canSend(row.domainId) : true;
    const unread = await backends
      .of(row)
      .unread()
      .catch(() => null);
    const data: Mailbox = {
      address: row.address,
      name: row.name,
      source: row.source,
      aliases: row.aliases.map((address) => ({ address, name: row.name })),
      signature: row.signature,
      capabilities: {
        labels: false,
        manageFolders: true,
        deleteForever: true,
        send: canSend,
        scheduledSend: true,
        threads: hosted,
      },
      status: hosted
        ? canSend
          ? { state: 'ok', message: null }
          : {
              state: 'error',
              message: "The domain's DNS records fail: this mailbox can't send for now.",
            }
        : row.linkError
          ? { state: 'error', message: row.linkError }
          : { state: 'ok', message: null },
      unread,
      quota: hosted ? { used: row.usedBytes, limit: row.quotaBytes } : null,
    };
    return {
      id: row.id,
      parentId: null,
      url: appEndpoint(
        appUrl,
        fillPath(MAIL_PAGE_PATHS.mailbox, {
          providerId: appId,
          ownerId: row.ownerId,
          mailboxId: row.id,
        }),
      ),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      data,
    };
  }

  function requireOwner(call: ProviderCall) {
    if (call.actorId !== call.ownerId || call.within) {
      throw new HTTPException(403, { message: 'Only its owner does this.' });
    }
  }

  const reach = (call: ProviderCall, id: string) => reachMailbox(mailboxes, call, id);

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const provider: TypeProvider = {
    async list(call) {
      const rows = mailboxes
        .owned(call.ownerId)
        .filter(
          (row) =>
            !call.within || (call.within.type === MAILBOX_TYPE_ID && call.within.id === row.id),
        );
      return Promise.all(rows.map(toEntity));
    },

    async read(call, id) {
      return toEntity(reach(call, id));
    },

    /** An address of the account's own, on a domain open to everyone or on one of its own. */
    async create(call, _parentId, input) {
      requireOwner(call);
      const { address, name } = parseOrRefuse(MailboxInputSchema, await input.json());
      const domain = domains.findByName(domainOf(address));
      if (domain?.status !== 'verified') {
        throw new HTTPException(400, {
          message: `${domainOf(address)} is not a verified domain of this server.`,
        });
      }
      const own = domain.ownerId === call.ownerId;
      if (!own && (domain.ownerId !== null || domain.addressPolicy !== 'everyone')) {
        throw new HTTPException(403, {
          message: 'Only administrators make addresses on this domain.',
        });
      }
      return toEntity(
        mailboxes.createHosted(
          { ownerId: call.ownerId, address, name, quotaBytes: null },
          call.actorId,
        ),
      );
    },

    async update(call, id, { input }) {
      const row = reach(call, id);
      if (!input) return toEntity(row);
      const change = parseOrRefuse(MailboxUpdateSchema, await input.json());
      return toEntity(mailboxes.update(row.id, change));
    },

    async delete(call, id) {
      requireOwner(call);
      const row = reach(call, id);
      if (row.source === 'hosted') {
        const domain = row.domainId ? domains.find(row.domainId) : undefined;
        const deletable =
          domain !== undefined &&
          (domain.ownerId === call.ownerId ||
            (domain.ownerId === null && domain.addressPolicy === 'everyone'));
        if (!domain || !deletable) {
          throw new HTTPException(403, { message: 'Only administrators delete this mailbox.' });
        }
        if (domain.postmasterMailboxId === row.id)
          domains.update(domain.id, { postmasterMailboxId: null });
      }
      backends.forget(row.id);
      await mailboxes.delete(row.id, call.actorId);
    },

    operations: {
      async [MAILBOX_OPERATIONS.folders](call, id, request) {
        requireMethod(request, 'GET');
        return json({ folders: await backends.of(reach(call, id)).folders() });
      },

      async [MAILBOX_OPERATIONS.createFolder](call, id, request) {
        requireMethod(request, 'POST');
        const { name, parentId } = parseOrRefuse(MailFolderCreationSchema, await jsonOf(request));
        return json(await backends.of(reach(call, id)).createFolder(name, parentId), 201);
      },

      async [MAILBOX_OPERATIONS.updateFolder](call, id, request) {
        requireMethod(request, 'POST');
        const change = parseOrRefuse(MailFolderChangeSchema, await jsonOf(request));
        return json(await backends.of(reach(call, id)).updateFolder(change));
      },

      async [MAILBOX_OPERATIONS.deleteFolder](call, id, request) {
        requireMethod(request, 'POST');
        const { id: folderId } = parseOrRefuse(MailFolderRefSchema, await jsonOf(request));
        const row = reach(call, id);
        await backends.of(row).deleteFolder(folderId);
        // Its emails went to the trash.
        changes?.emails(row, 'updated');
        return new Response(null, { status: 204 });
      },

      async [MAILBOX_OPERATIONS.emptyFolder](call, id, request) {
        requireMethod(request, 'POST');
        const { folder } = parseOrRefuse(MailEmptyFolderSchema, await jsonOf(request));
        const row = reach(call, id);
        await backends.of(row).emptyFolder(folder);
        changes?.emails(row, 'deleted');
        return new Response(null, { status: 204 });
      },

      async [MAILBOX_OPERATIONS.bulk](call, id, request) {
        requireMethod(request, 'POST');
        const change = parseOrRefuse(MailBulkChangeSchema, await jsonOf(request));
        const row = reach(call, id);
        const backend = backends.of(row);
        const rules = fixedFolderRules(backend);
        const result: MailBulkResult = { done: [], failed: [] };
        try {
          for (const emailId of change.ids) {
            try {
              if (change.action === 'move' && change.folder)
                await rules.move(emailId, change.folder);
              switch (change.action) {
                case 'trash':
                  await rules.trash(emailId);
                  await backend.trash(emailId);
                  break;
                case 'delete':
                  await backend.deleteForever(emailId);
                  break;
                default: {
                  const updated = await backend.update(
                    emailId,
                    change.action === 'move'
                      ? { folder: change.folder }
                      : change.action === 'read' || change.action === 'unread'
                        ? { seen: change.action === 'read' }
                        : { flagged: change.action === 'flag' },
                  );
                  if (!updated) throw new HTTPException(404);
                }
              }
              result.done.push(emailId);
            } catch (error) {
              // The mailbox's server failing fails them all: that one is the caller's to hear.
              if (error instanceof HTTPException && error.status === 502) throw error;
              result.failed.push(emailId);
            }
          }
        } finally {
          // What was done before the mailbox's server failed is done too.
          if (result.done.length > 0) {
            changes?.emails(row, change.action === 'delete' ? 'deleted' : 'updated');
          }
        }
        return json(result);
      },

      async [MAILBOX_OPERATIONS.send](call, id, request) {
        requireMethod(request, 'POST');
        const row = reach(call, id);
        const length = request.headers.get('content-length');
        const { draft, files } = await draftOf(
          () => request.formData(),
          length ? Number(length) : null,
        );
        const saved = await sending().saveDraft(row, draft, files);
        const result = await sending().send(row, saved.id, call.actorId, null);
        return json(result);
      },
      /** An email in plain words, saved as a draft: the sender and the HTML are Mail's to fill. */
      async [MAILBOX_OPERATIONS.writeDraft](call, id, request) {
        requireMethod(request, 'POST');
        const row = reach(call, id);
        const words = parseOrRefuse(MailWriteInputSchema, await jsonOf(request));
        const saved = await sending().saveDraft(row, draftOfWords(words, row.address), []);
        return json({ id: saved.id });
      },
      /** The same, sent at once or at `at`. */
      async [MAILBOX_OPERATIONS.sendMessage](call, id, request) {
        requireMethod(request, 'POST');
        const row = reach(call, id);
        const { at, ...words } = parseOrRefuse(MailSendMessageInputSchema, await jsonOf(request));
        const saved = await sending().saveDraft(row, draftOfWords(words, row.address), []);
        return json(await sending().send(row, saved.id, call.actorId, at ? new Date(at) : null));
      },
    },
  };

  return { [MAILBOX_TYPE_ID]: provider };
}
