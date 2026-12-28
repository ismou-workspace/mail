import type { ProviderCall, TypeProvider } from '@ismou-workspace/app-server';
import { appEndpoint, fillPath, type ProviderEntity } from '@ismou-workspace/contracts';
import {
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailBulkChange,
  MailBulkChangeSchema,
  type MailBulkResult,
  type Mailbox,
  MailboxInputSchema,
  MailboxUpdateSchema,
  MailboxVisibilitySchema,
  MailEmptyFolderSchema,
  MailFolderChangeSchema,
  MailFolderCreationSchema,
  MailFolderRefSchema,
  MailMarkReadSchema,
} from '@ismou-workspace/mail-contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { DomainService } from '../domains/domain.service';
import type { SendingService } from '../emails/sending.service';
import type { ImapCheck } from '../imap/imap-check.service';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { OwnMailboxes } from '../mailboxes/own-mailboxes';
import type { PreferencesService } from '../preferences/preferences.service';
import type { Backends } from './backends';
import { fixedFolderRules } from './fixed-folders';
import { folderAt, folderPathOf } from './folder-paths';
import type { EmailView, MailBackend, Moved } from './mail-backend';
import { createMailboxTools } from './mailbox.tools';
import { draftOf, jsonOf, parseOrRefuse, requireMethod } from './provider-input';

export interface MailboxProvidersOptions {
  appId: string;
  appUrl: string;
  mailboxes: MailboxService;
  domains: DomainService;
  own: OwnMailboxes;
  preferences: PreferencesService;
  backends: Backends;
  sending: () => SendingService;
  imapCheck: ImapCheck;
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

/** One email's part of a bulk change; `null` when it was so already. */
async function changeOne(
  backend: MailBackend,
  rules: ReturnType<typeof fixedFolderRules>,
  change: MailBulkChange,
  before: EmailView,
): Promise<Moved | null> {
  const { id, data } = before;
  switch (change.action) {
    case 'move':
      await rules.move(id, change.folder as string);
      return backend.move(id, change.folder as string);
    case 'trash':
      return backend.trash(id);
    case 'restore':
      return backend.restore(id, change.folder);
    case 'delete':
      await backend.deleteForever(id);
      return { id: null };
    case 'read':
    case 'unread': {
      const seen = change.action === 'read';
      if (data.unread !== seen) return null;
      return (await backend.update(id, { seen })) ? { id } : null;
    }
    case 'flag':
    case 'unflag': {
      const flagged = change.action === 'flag';
      if (data.flagged === flagged) return null;
      return (await backend.update(id, { flagged })) ? { id } : null;
    }
  }
}

/** The app's mailboxes (hosted and linked), provided as `mail.mailbox`. */
export function createMailboxProviders({
  appId,
  appUrl,
  mailboxes,
  domains,
  own,
  preferences,
  backends,
  sending,
  imapCheck,
  changes,
}: MailboxProvidersOptions): Record<string, TypeProvider> {
  /** As `actorId` reads it: its visibility is theirs. */
  async function toEntity(row: MailboxRow, actorId: string): Promise<ProviderEntity> {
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
      visible: mailboxes.isVisible(row.id, actorId),
      checkedAt: row.checkedAt?.toISOString() ?? null,
      triedAt: row.triedAt?.toISOString() ?? null,
      // The owner's setting; a linked server's trash is its provider's to empty.
      trashDays: hosted ? preferences.get(row.ownerId).trashDays : null,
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
      return Promise.all(rows.map((row) => toEntity(row, call.actorId)));
    },

    async read(call, id) {
      return toEntity(reach(call, id), call.actorId);
    },

    /** An address of the account's own, on a domain open to everyone or on one of its own. */
    async create(call, _parentId, input) {
      requireOwner(call);
      const fields = parseOrRefuse(MailboxInputSchema, await input.json());
      return toEntity(own.create(call.ownerId, fields, call.actorId), call.actorId);
    },

    async update(call, id, { input }) {
      const row = reach(call, id);
      if (!input) return toEntity(row, call.actorId);
      const change = parseOrRefuse(MailboxUpdateSchema, await input.json());
      return toEntity(mailboxes.update(row.id, change), call.actorId);
    },

    async delete(call, id) {
      requireOwner(call);
      await own.delete(reach(call, id), call.actorId);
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
        const deleted = await backends.of(row).deleteFolder(folderId);
        // Its emails went to the trash.
        changes?.emails(row, 'updated');
        return json(deleted);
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
              const before = await backend.read(emailId);
              if (!before) throw new HTTPException(404);
              const moved = await changeOne(backend, rules, change, before);
              // Only what changed: undoing it touches nothing else.
              if (!moved) continue;
              result.done.push({
                previousId: emailId,
                id: moved.id,
                previousFolder: before.data.folders[0] ?? '',
              });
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

      async [MAILBOX_OPERATIONS.markRead](call, id, request) {
        requireMethod(request, 'POST');
        const { folder } = parseOrRefuse(MailMarkReadSchema, await jsonOf(request));
        const row = reach(call, id);
        const backend = backends.of(row);
        const folders = await backend.folders();
        const path = folderPathOf(folder);
        const found =
          path === undefined
            ? folders.find((item) => item.id === folder || item.role === folder)
            : folderAt(folders, path);
        const marked = found ? await backend.markRead(found.id) : [];
        if (marked.length > 0) changes?.emails(row, 'updated');
        return json({
          done: marked.map((emailId) => ({
            previousId: emailId,
            id: emailId,
            previousFolder: found?.id ?? '',
          })),
          failed: [],
        } satisfies MailBulkResult);
      },

      async [MAILBOX_OPERATIONS.visibility](call, id, request) {
        requireMethod(request, 'PUT');
        const { visible } = parseOrRefuse(MailboxVisibilitySchema, await jsonOf(request));
        const row = reach(call, id);
        mailboxes.setVisible(row.id, call.actorId, visible);
        changes?.mailbox(row);
        return new Response(null, { status: 204 });
      },

      async [MAILBOX_OPERATIONS.check](call, id, request) {
        requireMethod(request, 'POST');
        const row = reach(call, id);
        if (row.source !== 'imap')
          throw new HTTPException(400, { message: 'Mail arrives here by itself.' });
        return json(await imapCheck.check(row));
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
        try {
          return json(sending().send(row, saved.id, call.actorId, null));
        } catch (error) {
          if (!(error instanceof HTTPException)) throw error;
          // The draft stays, and the sender learns which: nothing typed is lost.
          return json({ error: { message: error.message, draftId: saved.id } }, error.status);
        }
      },
    },
  };

  provider.tools = createMailboxTools({ reach, backends, toEntity, changes });

  return { [MAILBOX_TYPE_ID]: provider };
}
