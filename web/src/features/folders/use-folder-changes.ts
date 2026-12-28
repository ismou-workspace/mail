import { callEntityOperationJson, entityTarget, useUndoable } from '@ismou-workspace/app-react';
import {
  MAIL_BULK_MAX,
  MAILBOX_OPERATIONS,
  MailBulkResultSchema,
  type MailFolderDeletion,
  MailFolderDeletionSchema,
  MailFolderSchema,
} from '@ismou-workspace/mail-contracts';
import { useQueryClient } from '@tanstack/react-query';
import type { z } from 'zod';
import { useMessages } from '../../translations';
import { refreshMail } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { useFailure } from '../shell/use-failure';
import type { CommonFolder } from './folder-paths';

const call = <Data extends z.ZodType>(
  mailbox: MailboxEntity,
  operation: string,
  schema: Data,
  body: unknown,
) => callEntityOperationJson(entityTarget(mailbox), operation, schema, { body });

/** Making, renaming and deleting common folders: each in every mailbox that has it. */
export function useFolderChanges() {
  const t = useMessages();
  const queryClient = useQueryClient();
  const { done } = useUndoable();
  const fail = useFailure();

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      fail(error);
    } finally {
      await refreshMail(queryClient);
    }
  };

  const create = (mailboxes: readonly MailboxEntity[], name: string) =>
    run(async () => {
      for (const mailbox of mailboxes) {
        await call(mailbox, MAILBOX_OPERATIONS.createFolder, MailFolderSchema, {
          name,
          parentId: null,
        });
      }
      done({ message: t.folders.created(name) });
    });

  const rename = (folder: CommonFolder, name: string) =>
    run(async () => {
      for (const { mailbox, folder: one } of folder.in) {
        await call(mailbox, MAILBOX_OPERATIONS.updateFolder, MailFolderSchema, {
          id: one.id,
          name,
        });
      }
      done({ message: t.folders.renamed });
    });

  const remove = (folder: CommonFolder) =>
    run(async () => {
      const deleted: { mailbox: MailboxEntity; folders: MailFolderDeletion['folders'] }[] = [];
      for (const { mailbox, folder: one } of folder.in) {
        const { folders } = await call(
          mailbox,
          MAILBOX_OPERATIONS.deleteFolder,
          MailFolderDeletionSchema,
          { id: one.id },
        );
        deleted.push({ mailbox, folders });
      }
      done({
        message: t.folders.deleted(folder.path),
        undo: () =>
          run(async () => {
            for (const { mailbox, folders } of deleted) await restore(mailbox, folders, folder);
          }),
      });
    });

  return { create, rename, remove };
}

/** Makes the folders again, parents first, and puts their emails back. */
async function restore(
  mailbox: MailboxEntity,
  folders: { path: string; emails: string[] }[],
  deleted: CommonFolder,
) {
  const made = new Map<string, string>();
  const parentPath = (path: string) => path.split('/').slice(0, -1).join('/');
  const depth = (path: string) => path.split('/').length;
  const original = deleted.in.find((one) => one.mailbox.id === mailbox.id)?.folder;
  for (const folder of [...folders].sort((a, b) => depth(a.path) - depth(b.path))) {
    const parent = made.get(parentPath(folder.path)) ?? original?.parentId ?? null;
    const { id } = await call(mailbox, MAILBOX_OPERATIONS.createFolder, MailFolderSchema, {
      name: folder.path.split('/').at(-1),
      parentId: parent,
    });
    made.set(folder.path, id);
    for (let at = 0; at < folder.emails.length; at += MAIL_BULK_MAX) {
      await call(mailbox, MAILBOX_OPERATIONS.bulk, MailBulkResultSchema, {
        ids: folder.emails.slice(at, at + MAIL_BULK_MAX),
        action: 'restore',
        folder: id,
      });
    }
  }
}
