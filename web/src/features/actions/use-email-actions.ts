import {
  callEntityOperationJson,
  entityKey,
  entityTarget,
  useUndoable,
} from '@ismou-workspace/app-react';
import {
  MAIL_BULK_MAX,
  MAILBOX_OPERATIONS,
  type MailBulkResult,
  MailBulkResultSchema,
} from '@ismou-workspace/mail-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import { useMessages } from '../../translations';
import { type EmailEntity, refreshMail, updateCachedEmails } from '../emails/use-emails';
import { folderPath } from '../folders/folder-paths';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';
import { type EmailState, useEmailState } from './use-email-state';

export type Change =
  | { action: 'read' | 'unread' | 'flag' | 'unflag' | 'trash' | 'restore' | 'delete' }
  /** `folder`: a role, an id or `name:<path>`. */
  | { action: 'move'; folder: string; label?: string };

type Done = MailBulkResult['done'];
interface Batch {
  mailbox: MailboxEntity;
  emails: EmailEntity[];
}

/** Whether a change does anything to an email. */
export function applies(
  change: Change,
  email: EmailEntity,
  state: EmailState,
  folderId: (wanted: string) => string | undefined,
): boolean {
  if (!state.write) return false;
  switch (change.action) {
    case 'read':
      return email.data.unread;
    case 'unread':
      return !email.data.unread;
    case 'flag':
      return !email.data.flagged;
    case 'unflag':
      return email.data.flagged;
    case 'trash':
      return !state.trashed;
    case 'restore':
      return state.trashed;
    case 'delete':
      return state.forever;
    case 'move': {
      if (state.fixed) return false;
      const target = folderId(change.folder);
      return target === undefined || !email.data.folders.includes(target);
    }
  }
}

const chunks = <T>(all: readonly T[]) =>
  Array.from({ length: Math.ceil(all.length / MAIL_BULK_MAX) }, (_, at) =>
    all.slice(at * MAIL_BULK_MAX, (at + 1) * MAIL_BULK_MAX),
  );

function send(mailbox: MailboxEntity, ids: string[], change: Change) {
  return callEntityOperationJson(
    entityTarget(mailbox),
    MAILBOX_OPERATIONS.bulk,
    MailBulkResultSchema,
    {
      body: {
        ids,
        action: change.action,
        ...(change.action === 'move' && { folder: change.folder }),
      },
    },
  );
}

/** The inverse of a change over what it really did; `null`: it can't be undone. */
async function revert(mailbox: MailboxEntity, change: Change, done: Done) {
  const ids = done.map((one) => one.id ?? one.previousId);
  const each = async (action: 'read' | 'unread' | 'flag' | 'unflag' | 'trash') => {
    for (const chunk of chunks(ids)) await send(mailbox, chunk, { action });
  };
  /** Back where each was. */
  const home = async (action: 'move' | 'restore') => {
    for (const folder of new Set(done.map((one) => one.previousFolder))) {
      const some = done
        .filter((one) => one.previousFolder === folder)
        .map((one) => one.id ?? one.previousId);
      for (const chunk of chunks(some)) {
        await callEntityOperationJson(
          entityTarget(mailbox),
          MAILBOX_OPERATIONS.bulk,
          MailBulkResultSchema,
          { body: { ids: chunk, action, folder } },
        );
      }
    }
  };
  switch (change.action) {
    case 'read':
      return each('unread');
    case 'unread':
      return each('read');
    case 'flag':
      return each('unflag');
    case 'unflag':
      return each('flag');
    case 'move':
      return home('move');
    case 'trash':
      return home('restore');
    case 'restore':
      return each('trash');
    case 'delete':
      return;
  }
}

/** What the screen shows of an email changed, before the server says. */
function optimistic(change: Change, keys: ReadonlySet<string>) {
  return (email: EmailEntity): EmailEntity | null => {
    if (!keys.has(entityKey(email))) return email;
    switch (change.action) {
      case 'read':
      case 'unread':
        return { ...email, data: { ...email.data, unread: change.action === 'unread' } };
      case 'flag':
      case 'unflag':
        return { ...email, data: { ...email.data, flagged: change.action === 'flag' } };
      default:
        return null;
    }
  };
}

/** Changes to one or many emails, each mailbox at once, each undone by its inverse. */
export function useEmailActions() {
  const t = useMessages();
  const { stateOf, foldersOf } = useEmailState();
  const queryClient = useQueryClient();
  const { done: toast } = useUndoable();
  const fail = useFailure();

  const again = useRef<(emails: readonly EmailEntity[], change: Change) => unknown>(() => {});
  const apply = useCallback(
    async (emails: readonly EmailEntity[], change: Change) => {
      const batches = new Map<string, Batch>();
      for (const email of emails) {
        const state = stateOf(email);
        const folders = foldersOf(state.mailbox);
        const folderId = (wanted: string) =>
          folders.find(
            (folder) =>
              folder.id === wanted ||
              folder.role === wanted ||
              `name:${folderPath(folder, folders)}`.toLowerCase() === wanted.toLowerCase(),
          )?.id;
        if (!state.mailbox || !applies(change, email, state, folderId)) continue;
        const key = entityKey(state.mailbox);
        const batch = batches.get(key) ?? { mailbox: state.mailbox, emails: [] };
        batch.emails.push(email);
        batches.set(key, batch);
      }
      if (batches.size === 0) return;
      updateCachedEmails(
        queryClient,
        optimistic(change, new Set([...batches.values()].flatMap((b) => b.emails.map(entityKey)))),
      );
      const results: { mailbox: MailboxEntity; done: Done }[] = [];
      let failed = 0;
      try {
        for (const { mailbox, emails: some } of batches.values()) {
          for (const chunk of chunks(some)) {
            const result = await send(
              mailbox,
              chunk.map((email) => email.id),
              change,
            );
            results.push({ mailbox, done: result.done });
            failed += result.failed.length;
          }
        }
      } catch (error) {
        const moved = new Set(
          results.flatMap((one) =>
            one.done.map((done) => `${entityKey(one.mailbox)}/${done.previousId}`),
          ),
        );
        const left = [...batches.entries()].flatMap(([mailbox, batch]) =>
          batch.emails.filter((email) => !moved.has(`${mailbox}/${email.id}`)),
        );
        await refreshMail(queryClient);
        // No Undo beside it: one message at a time.
        fail(error, undefined, () => again.current(left, change));
        return;
      }
      await refreshMail(queryClient);
      const count = results.reduce((total, one) => total + one.done.length, 0);
      const notMoved = failed > 0 ? t.moved.failed(failed) : '';
      if (count === 0 || change.action === 'delete') {
        if (notMoved) toast({ message: notMoved });
        return;
      }
      // One toast at a time: what failed is said with what was done, which can be undone.
      toast({
        message: [message(t, change, count), notMoved].filter(Boolean).join('. '),
        undo: async () => {
          for (const { mailbox, done } of results) await revert(mailbox, change, done);
          await refreshMail(queryClient);
        },
      });
    },
    [stateOf, foldersOf, queryClient, toast, fail, t],
  );

  again.current = apply;

  return { apply, stateOf, foldersOf };
}

function message(t: ReturnType<typeof useMessages>, change: Change, count: number): string {
  switch (change.action) {
    case 'read':
      return t.moved.read;
    case 'unread':
      return t.moved.unread;
    case 'flag':
      return t.moved.starred;
    case 'unflag':
      return t.moved.unstarred;
    case 'trash':
      return t.moved.trash(count);
    case 'restore':
      return t.moved.restored;
    case 'delete':
      return '';
    case 'move':
      return change.folder === 'archive'
        ? t.moved.archived(count)
        : change.folder === 'inbox'
          ? t.moved.inbox(count)
          : change.folder === 'spam'
            ? t.moved.spam(count)
            : t.moved.folder(change.label ?? change.folder.replace(/^name:/, ''), count);
  }
}
