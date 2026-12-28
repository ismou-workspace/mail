import type { ProviderCall, ToolContext, TypeProvider } from '@ismou-workspace/app-server';
import type { ProviderEntity, ToolResult } from '@ismou-workspace/contracts';
import {
  isFolderRole,
  MailMarkReadToolSchema,
  MailMoveToolSchema,
  MailReplyToolSchema,
  MailSendDraftToolSchema,
  MailSendInputSchema,
  MailStarToolSchema,
  MailWriteInputSchema,
  type ParsedMailDraft,
} from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import { draftOfWords } from '../emails/plain-text';
import { replyDraft } from '../emails/reply-draft';
import type { SendingService, UploadedFile } from '../emails/sending.service';
import type { UnsubscribeService } from '../emails/unsubscribe.service';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { PreferencesService } from '../preferences/preferences.service';
import type { Backends } from './backends';
import { fixedFolderRules } from './fixed-folders';
import { folderPath } from './folder-paths';
import type { EmailView, MailBackend, Moved } from './mail-backend';
import { reachMailbox } from './mailbox.providers';
import { parseOrRefuse } from './provider-input';

export interface EmailToolsOptions {
  mailboxes: MailboxService;
  backends: Backends;
  sending: () => SendingService;
  unsubscriber: () => UnsubscribeService;
  preferences: PreferencesService;
  mailboxOfEmail: (call: ProviderCall, emailId: string) => MailboxRow;
  readEmail: (
    call: ProviderCall,
    emailId: string,
  ) => Promise<{ mailbox: MailboxRow; view: EmailView }>;
  toEntity: (view: EmailView, ownerId: string) => ProviderEntity;
  changes?: MailChanges;
}

/** The email acted on (`target: "entity"`: the platform checked there is one). */
const targetOf = ({ entityId }: ToolContext) => entityId as string;

const uploadsOf = (files: readonly File[]): Promise<UploadedFile[]> =>
  Promise.all(
    files.map(async (file) => ({
      name: file.name || 'file',
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );

/** A folder as the `move` tool names it: its role, else its path. */
async function folderWords(backend: MailBackend, id: string): Promise<string> {
  const folders = await backend.folders();
  const folder = folders.find((item) => item.id === id);
  if (!folder) return 'inbox';
  return folder.role ?? folderPath(folder, folders);
}

/**
 * The tools of `mail.email`: each answers the email as it is now and the call that takes it
 * back. Sending goes the way a person's does: held for the undo time, or scheduled.
 */
export function createEmailTools({
  mailboxes,
  backends,
  sending,
  unsubscriber,
  preferences,
  mailboxOfEmail,
  readEmail,
  toEntity,
  changes,
}: EmailToolsOptions): NonNullable<TypeProvider['tools']> {
  /** The mailbox written from: the one named, else the owner's first. */
  function writingIn(call: ProviderCall, parentId: string | null | undefined): MailboxRow {
    if (parentId) return reachMailbox(mailboxes, call, parentId);
    const [first] = call.within ? [] : mailboxes.owned(call.ownerId);
    if (!first) throw new HTTPException(422, { message: 'There is no mailbox to write from.' });
    return first;
  }

  /** The words under the mailbox's signature. */
  const signed = (draft: ParsedMailDraft, mailbox: MailboxRow): ParsedMailDraft =>
    mailbox.signature ? { ...draft, html: `${draft.html}<br>${mailbox.signature}` } : draft;

  async function written(call: ProviderCall, tool: ToolContext) {
    const words = parseOrRefuse(MailWriteInputSchema, tool.input);
    const mailbox = writingIn(call, tool.parentId);
    const draft = signed(draftOfWords(words, mailbox.address), mailbox);
    const saved = await sending().saveDraft(mailbox, draft, await uploadsOf(tool.files));
    return { mailbox, draft: saved };
  }

  async function answer(call: ProviderCall, id: string): Promise<ProviderEntity> {
    return toEntity((await readEmail(call, id)).view, call.ownerId);
  }

  async function sendHeld(
    call: ProviderCall,
    mailbox: MailboxRow,
    draftId: string,
    at: string | null,
  ): Promise<ToolResult> {
    sending().send(mailbox, draftId, call.actorId, at ? new Date(at) : null);
    return {
      entity: await answer(call, draftId),
      undo: { tool: 'cancel_send', entity: draftId, input: {} },
    };
  }

  /** The email after a change of folder, and the call that takes it back. */
  async function moved(
    call: ProviderCall,
    id: string,
    mailbox: MailboxRow,
    work: (backend: MailBackend, before: EmailView) => Promise<Moved | null>,
    undoOf: (backend: MailBackend, before: EmailView) => Promise<ToolResult['undo']>,
  ): Promise<ToolResult> {
    const backend = backends.of(mailbox);
    const before = await backend.read(id);
    if (!before) throw new HTTPException(404, { message: 'No such email.' });
    const undo = await undoOf(backend, before);
    const done = await work(backend, before);
    if (!done) return { entity: toEntity(before, call.ownerId) };
    changes?.mailbox(mailbox);
    // A linked server may not say where it went: nothing to answer, nothing to take back.
    if (done.id === null) return {};
    return {
      entity: await answer(call, done.id),
      undo: undo && { ...undo, entity: done.id },
    };
  }

  const moveTo = (call: ProviderCall, id: string, folder: string) =>
    moved(
      call,
      id,
      mailboxOfEmail(call, id),
      async (backend) => {
        await fixedFolderRules(backend).move(id, folder);
        return backend.move(id, folder);
      },
      async (backend, before) => ({
        tool: 'move',
        input: { folder: await folderWords(backend, before.data.folders[0] ?? '') },
      }),
    );

  async function flag(
    call: ProviderCall,
    id: string,
    tool: string,
    change: { seen?: boolean; flagged?: boolean },
    was: (view: EmailView) => Record<string, boolean>,
  ): Promise<ToolResult> {
    const { mailbox, view } = await readEmail(call, id);
    const after = await backends.of(mailbox).update(id, change);
    if (!after) throw new HTTPException(404, { message: 'No such email.' });
    changes?.mailbox(mailbox);
    return {
      entity: toEntity(after, call.ownerId),
      undo: { tool, entity: id, input: was(view) },
    };
  }

  return {
    async write_draft(call, tool): Promise<ToolResult> {
      const { draft } = await written(call, tool);
      return {
        entity: toEntity(draft, call.ownerId),
        undo: { tool: 'trash', entity: draft.id, input: {} },
      };
    },

    async send(call, tool): Promise<ToolResult> {
      const { at } = parseOrRefuse(MailSendInputSchema, tool.input);
      const { mailbox, draft } = await written(call, tool);
      return sendHeld(call, mailbox, draft.id, at);
    },

    async reply(call, tool): Promise<ToolResult> {
      const { mailbox, view } = await readEmail(call, targetOf(tool));
      const input = parseOrRefuse(MailReplyToolSchema, tool.input);
      const draft = await replyDraft(backends.of(mailbox), mailbox, view, input);
      const sign = preferences.get(call.actorId).signReplies;
      const saved = await sending().saveDraft(mailbox, sign ? signed(draft, mailbox) : draft, []);
      return sendHeld(call, mailbox, saved.id, input.at);
    },

    async send_draft(call, tool): Promise<ToolResult> {
      const { at } = parseOrRefuse(MailSendDraftToolSchema, tool.input);
      const id = targetOf(tool);
      return sendHeld(call, mailboxOfEmail(call, id), id, at);
    },

    async cancel_send(call, tool): Promise<ToolResult> {
      const id = targetOf(tool);
      sending().cancelSend(mailboxOfEmail(call, id), id);
      return { entity: await answer(call, id) };
    },

    async mark_read(call, tool): Promise<ToolResult> {
      const { read } = parseOrRefuse(MailMarkReadToolSchema, tool.input);
      return flag(call, targetOf(tool), 'mark_read', { seen: read }, (view) => ({
        read: !view.data.unread,
      }));
    },

    async star(call, tool): Promise<ToolResult> {
      const { starred } = parseOrRefuse(MailStarToolSchema, tool.input);
      return flag(call, targetOf(tool), 'star', { flagged: starred }, (view) => ({
        starred: view.data.flagged,
      }));
    },

    async move(call, tool): Promise<ToolResult> {
      const { folder } = parseOrRefuse(MailMoveToolSchema, tool.input);
      return moveTo(call, targetOf(tool), isFolderRole(folder) ? folder : `name:${folder}`);
    },

    async archive(call, tool): Promise<ToolResult> {
      return moveTo(call, targetOf(tool), 'archive');
    },

    async trash(call, tool): Promise<ToolResult> {
      const id = targetOf(tool);
      return moved(
        call,
        id,
        mailboxOfEmail(call, id),
        (backend) => backend.trash(id),
        async () => ({ tool: 'restore', input: {} }),
      );
    },

    async restore(call, tool): Promise<ToolResult> {
      const id = targetOf(tool);
      return moved(
        call,
        id,
        mailboxOfEmail(call, id),
        (backend) => backend.restore(id),
        async () => ({ tool: 'trash', input: {} }),
      );
    },

    async unsubscribe(call, tool): Promise<ToolResult> {
      const id = targetOf(tool);
      const result = await unsubscriber().unsubscribe(mailboxOfEmail(call, id), id, call.actorId);
      return {
        entity: await answer(call, id),
        undo:
          result.state === 'sending'
            ? { tool: 'cancel_send', entity: result.id, input: {} }
            : undefined,
      };
    },
  };
}
