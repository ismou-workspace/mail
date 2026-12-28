import { Button, Dialog, Field } from '@ismou-workspace/ui';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { type CommonFolder, nameTaken } from './folder-paths';

/** Names a new folder, or renames one. */
export function FolderNameDialog({
  folder,
  folders,
  onSubmit,
  onClose,
}: {
  /** The folder renamed; a new one otherwise. */
  folder?: CommonFolder;
  folders: readonly CommonFolder[];
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const t = useMessages();
  const [name, setName] = useState(folder?.path.split('/').at(-1) ?? '');
  const slash = /[/\\]/.test(name);
  const taken = nameTaken(folders, name, folder?.path ?? null);
  const error = slash ? t.actions.noSlash : taken ? t.folders.taken(name.trim()) : undefined;
  const submit = () => {
    if (!name.trim() || error) return;
    onClose();
    onSubmit(name.trim());
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={folder ? t.folders.rename : t.actions.newFolder}
      actions={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="ink" disabled={!name.trim() || Boolean(error)} onClick={submit}>
            {folder ? t.folders.renameAction : t.folders.create}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field
          label={t.actions.folderName}
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          {...(error && { error })}
        />
      </form>
    </Dialog>
  );
}
