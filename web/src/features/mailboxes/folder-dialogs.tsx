import {
  callEntityOperation,
  callEntityOperationJson,
  entityTarget,
} from '@ismou-workspace/app-react';
import {
  MAILBOX_OPERATIONS,
  type MailFolder,
  MailFolderSchema,
} from '@ismou-workspace/mail-contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorAlert,
  FormField,
  Input,
  Stack,
} from '@ismou-workspace/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useMessages } from '../../translations';
import { useRefreshMail } from '../emails/use-emails';
import { foldersQueryKey, type MailboxEntity } from './use-mailboxes';

function useFolderChange<Input>(
  mailbox: MailboxEntity,
  run: (input: Input) => Promise<unknown>,
  onDone: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: foldersQueryKey(mailbox) });
      onDone();
    },
  });
}

export interface FolderDialogProps {
  mailbox: MailboxEntity;
  /** The folder renamed; a new one when left out. */
  folder?: MailFolder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Names a new folder of a mailbox, or renames one. */
export function FolderDialog({ mailbox, folder, open, onOpenChange }: FolderDialogProps) {
  const t = useMessages().folders.dialog;
  const id = useId();
  const [name, setName] = useState(folder?.name ?? '');
  const save = useFolderChange(
    mailbox,
    (value: string) =>
      folder
        ? callEntityOperationJson(
            entityTarget(mailbox),
            MAILBOX_OPERATIONS.updateFolder,
            MailFolderSchema,
            { body: { id: folder.id, name: value } },
          )
        : callEntityOperationJson(
            entityTarget(mailbox),
            MAILBOX_OPERATIONS.createFolder,
            MailFolderSchema,
            { body: { name: value, parentId: null } },
          ),
    () => onOpenChange(false),
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) save.mutate(name.trim());
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{folder ? t.renameTitle : t.createTitle}</DialogTitle>
            <DialogDescription>{mailbox.data.address}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.name} htmlFor={id} hint={t.nameHint}>
              <Input
                id={id}
                autoFocus
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <ErrorAlert title={t.failed} error={save.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
              {folder ? t.rename : t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteFolderDialogProps {
  mailbox: MailboxEntity;
  folder: MailFolder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Deletes a folder: what it holds goes to the trash. */
export function DeleteFolderDialog({
  mailbox,
  folder,
  open,
  onOpenChange,
}: DeleteFolderDialogProps) {
  const t = useMessages().folders.dialog;
  const remove = useFolderChange(
    mailbox,
    () =>
      callEntityOperation(entityTarget(mailbox), MAILBOX_OPERATIONS.deleteFolder, {
        body: { id: folder.id },
      }),
    () => onOpenChange(false),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.deleteTitle(folder.name)}</DialogTitle>
          <DialogDescription>{t.deleteDescription}</DialogDescription>
        </DialogHeader>
        <ErrorAlert title={t.failed} error={remove.error} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t.cancel}
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => remove.mutate(undefined)}
          >
            {t.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface EmptyTrashDialogProps {
  mailbox: MailboxEntity;
  /** Its trash. */
  folder: MailFolder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Empties the trash: what it holds is deleted for good. */
export function EmptyTrashDialog({ mailbox, folder, open, onOpenChange }: EmptyTrashDialogProps) {
  const t = useMessages().folders.dialog;
  const refresh = useRefreshMail();
  const empty = useMutation({
    mutationFn: () =>
      callEntityOperation(entityTarget(mailbox), MAILBOX_OPERATIONS.emptyFolder, {
        body: { folder: folder.id },
      }),
    onSuccess: () => onOpenChange(false),
    onSettled: () => refresh(),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.emptyTitle}</DialogTitle>
          <DialogDescription>{t.emptyDescription}</DialogDescription>
        </DialogHeader>
        <ErrorAlert title={t.failed} error={empty.error} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t.cancel}
          </Button>
          <Button variant="danger" loading={empty.isPending} onClick={() => empty.mutate()}>
            {t.empty}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
