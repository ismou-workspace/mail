import {
  callEntityOperationJson,
  createEntity,
  entityTarget,
  updateEntity,
} from '@ismou-workspace/app-react';
import {
  MAILBOX_OPERATIONS,
  MailSendResultSchema,
  MESSAGE_OPERATIONS,
  MESSAGE_TYPE_ID,
  MessageSchema,
} from '@ismou-workspace/mail-contracts';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import type { MessageEntity } from '../messages/use-messages';
import { type ComposeState, draftForm, draftInputOf } from './compose';

/** Sends what the composer holds: its draft, once saved, or a message written at once. */
export async function deliver(state: ComposeState, mailbox: MailboxEntity) {
  const { input } = draftInputOf(state, mailbox.data.signature);
  const form = draftForm(input, state.files);
  if (state.draft) {
    const { entity } = await updateEntity(entityTarget(state.draft), { body: form }, MessageSchema);
    return callEntityOperationJson(
      entityTarget(entity),
      MESSAGE_OPERATIONS.send,
      MailSendResultSchema,
      { body: { at: null } },
    );
  }
  return callEntityOperationJson(
    entityTarget(mailbox),
    MAILBOX_OPERATIONS.send,
    MailSendResultSchema,
    { body: form },
  );
}

/** Keeps what the composer holds as a draft in the mailbox: created, or the same one changed. */
export async function saveDraft(
  state: ComposeState,
  mailbox: MailboxEntity,
): Promise<MessageEntity> {
  const { input } = draftInputOf(state, mailbox.data.signature);
  const form = draftForm(input, state.files);
  if (state.draft) {
    return (await updateEntity(entityTarget(state.draft), { body: form }, MessageSchema)).entity;
  }
  const { entity } = await createEntity(
    {
      type: MESSAGE_TYPE_ID,
      providerId: mailbox.providerId,
      parent: { ownerId: mailbox.ownerId, id: mailbox.id, via: mailbox.access.via },
      body: form,
    },
    MessageSchema,
  );
  return entity;
}

/** The composer once its draft is saved: the files it sent are the draft's own now. */
export function afterSave(state: ComposeState, draft: MessageEntity): ComposeState {
  return {
    ...state,
    draft,
    files: [],
    keep: draft.data.attachments.filter((attachment) => !attachment.inline),
  };
}
