import {
  callEntityOperation,
  callEntityOperationJson,
  createEntity,
  entityOperationUrl,
  entityTarget,
  updateEntity,
} from '@ismou-workspace/app-react';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  EmailSchema,
  MailSendResultSchema,
} from '@ismou-workspace/mail-contracts';
import { uploadForm } from '@ismou-workspace/web-kit';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { type ComposeState, draftForm, draftInputOf } from './compose';

export interface SaveWatch {
  /** A new draft exists, whatever becomes of its files. */
  onCreated?: (draft: EmailEntity) => void;
  /** The share of the files sent so far (0 to 1). */
  onProgress?: (sent: number) => void;
}

/** Keeps what the composer holds as a draft: created, or the same one changed. */
export async function saveDraft(
  state: ComposeState,
  mailbox: MailboxEntity,
  signature: string | null,
  { onCreated, onProgress }: SaveWatch = {},
): Promise<EmailEntity> {
  const input = draftInputOf(state, signature);
  let { draft } = state;
  if (!draft) {
    const { entity } = await createEntity(
      {
        type: EMAIL_TYPE_ID,
        providerId: mailbox.providerId,
        parent: { ownerId: mailbox.ownerId, id: mailbox.id, via: mailbox.access.via },
        body: draftForm(input, []),
      },
      EmailSchema,
    );
    if (state.files.length === 0) return entity;
    draft = entity;
    onCreated?.(entity);
  } else if (state.files.length === 0) {
    const body = draftForm(input, []);
    return (await updateEntity(entityTarget(draft), { body }, EmailSchema)).entity;
  }
  const data = await uploadForm(
    entityOperationUrl(entityTarget(draft), EMAIL_OPERATIONS.save),
    EmailSchema,
    draftForm(input, state.files),
    { onProgress },
  );
  return { ...draft, data };
}

/** Holds a saved draft for the undo time, or schedules it. */
export function sendDraft(draft: EmailEntity, at: Date | null) {
  return callEntityOperationJson(entityTarget(draft), EMAIL_OPERATIONS.send, MailSendResultSchema, {
    body: { at: at?.toISOString() ?? null },
  });
}

export const cancelSend = (email: EmailEntity) =>
  callEntityOperation(entityTarget(email), EMAIL_OPERATIONS.cancelSend);

/**
 * The composer once its draft is saved. What was added since stays; the files sent are the
 * draft's own now.
 */
export function afterSave(
  current: ComposeState,
  saved: ComposeState,
  draft: EmailEntity,
): ComposeState {
  const held = draft.data.attachments.filter((one) => !one.inline);
  const removed = new Set(
    saved.keep.filter((one) => !current.keep.includes(one)).map((one) => one.name),
  );
  return {
    ...current,
    draft,
    files: current.files.filter((file) => !saved.files.includes(file)),
    keep: held.filter((one) => !removed.has(one.name)),
  };
}
