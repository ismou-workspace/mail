import { Button, Dialog, Field, List, Row } from '@ismou-workspace/ui';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import { OriginalDialog } from '../reader/original-dialog';
import { type MoveTarget, useMoveTargets } from './move-targets';
import { useEmailActions } from './use-email-actions';

export interface EmailDialogs {
  /** The folders to file these in, to choose from: the `V` key, "Move to" of a phone. */
  move: (emails: readonly EmailEntity[], after?: () => void) => void;
  /** Names a folder, made as the emails are filed there. */
  newFolder: (emails: readonly EmailEntity[], after?: () => void) => void;
  deleteForever: (emails: readonly EmailEntity[], after?: () => void) => void;
  viewOriginal: (email: EmailEntity) => void;
}

const Context = createContext<EmailDialogs | null>(null);

export function useEmailDialogs(): EmailDialogs {
  const value = useContext(Context);
  if (!value) throw new Error('useEmailDialogs needs an EmailDialogsProvider');
  return value;
}

type Open =
  | { kind: 'move' | 'folder' | 'delete'; emails: readonly EmailEntity[]; after?: () => void }
  | { kind: 'original'; email: EmailEntity };

export function EmailDialogsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open>();
  const value = useMemo<EmailDialogs>(
    () => ({
      move: (emails, after) => setOpen({ kind: 'move', emails, ...(after && { after }) }),
      newFolder: (emails, after) => setOpen({ kind: 'folder', emails, ...(after && { after }) }),
      deleteForever: (emails, after) =>
        setOpen({ kind: 'delete', emails, ...(after && { after }) }),
      viewOriginal: (email) => setOpen({ kind: 'original', email }),
    }),
    [],
  );
  const close = () => setOpen(undefined);
  return (
    <Context.Provider value={value}>
      {children}
      {open?.kind === 'original' && <OriginalDialog email={open.email} onClose={close} />}
      {open?.kind === 'move' && (
        <MoveDialog
          emails={open.emails}
          onNew={() => setOpen({ ...open, kind: 'folder' })}
          onClose={close}
          after={open.after}
        />
      )}
      {open?.kind === 'folder' && (
        <NewFolderDialog emails={open.emails} onClose={close} after={open.after} />
      )}
      {open?.kind === 'delete' && (
        <DeleteDialog emails={open.emails} onClose={close} after={open.after} />
      )}
    </Context.Provider>
  );
}

interface Props {
  emails: readonly EmailEntity[];
  onClose: () => void;
  after: (() => void) | undefined;
}

function MoveDialog({ emails, onNew, onClose, after }: Props & { onNew: () => void }) {
  const t = useMessages();
  const targetsOf = useMoveTargets();
  const { apply } = useEmailActions();
  const file = (target: MoveTarget) => {
    onClose();
    after?.();
    void apply(emails, { action: 'move', folder: target.folder, label: target.label });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t.actions.moveTo}
      actions={<Button onClick={onClose}>{t.common.cancel}</Button>}
    >
      <List>
        {targetsOf(emails).map((target) => (
          <Row key={target.folder} title={target.label} onOpen={() => file(target)} />
        ))}
        <Row title={t.actions.newFolder} onOpen={onNew} />
      </List>
    </Dialog>
  );
}

function NewFolderDialog({ emails, onClose, after }: Props) {
  const t = useMessages();
  const { apply } = useEmailActions();
  const [name, setName] = useState('');
  const slash = /[/\\]/.test(name);
  const create = () => {
    const folder = name.trim();
    if (!folder || slash) return;
    onClose();
    after?.();
    void apply(emails, { action: 'move', folder: `name:${folder}`, label: folder });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t.actions.newFolder}
      actions={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="ink" disabled={!name.trim() || slash} onClick={create}>
            {t.actions.move}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <Field
          label={t.actions.folderName}
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          {...(slash && { error: t.actions.noSlash })}
        />
      </form>
    </Dialog>
  );
}

function DeleteDialog({ emails, onClose, after }: Props) {
  const t = useMessages();
  const { apply } = useEmailActions();
  return (
    <Dialog
      open
      onClose={onClose}
      title={t.actions.deleteForeverTitle(emails.length)}
      actions={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant="danger"
            onClick={() => {
              onClose();
              after?.();
              void apply(emails, { action: 'delete' });
            }}
          >
            {t.actions.deleteForever}
          </Button>
        </>
      }
    >
      <p>{t.actions.noWayBack}</p>
    </Dialog>
  );
}
