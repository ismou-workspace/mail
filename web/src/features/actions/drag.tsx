import { entityKey } from '@ismou-workspace/app-react';
import { DragArea, DropBar, type DropPlace, type Held } from '@ismou-workspace/ui';
import { ArchiveIcon, FolderSimpleIcon, TrashIcon, TrayIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import { folderPath } from '../folders/folder-paths';
import { useMoveTargets } from './move-targets';
import { useEmailActions } from './use-email-actions';

/** How many of the most used folders the bar offers. */
const FOLDERS = 4;
const TRASH = 'trash';

/** The chosen rows when the held one is among them, else the held one alone. */
export function heldEmails(
  held: Held,
  emails: readonly EmailEntity[],
  chosen: readonly EmailEntity[],
) {
  if (chosen.some((email) => entityKey(email) === held.id)) return chosen;
  return emails.filter((email) => entityKey(email) === held.id);
}

export function EmailDrag({
  emails,
  chosen,
  onDropped,
  children,
}: {
  emails: readonly EmailEntity[];
  chosen: readonly EmailEntity[];
  onDropped: () => void;
  children: ReactNode;
}) {
  const { apply } = useEmailActions();
  return (
    <DragArea
      onDrop={(held, place) => {
        const dropped = heldEmails(held, emails, chosen);
        onDropped();
        if (place === TRASH) void apply(dropped, { action: 'trash' });
        else {
          void apply(dropped, {
            action: 'move',
            folder: place,
            label: place.replace(/^name:/, ''),
          });
        }
      }}
    >
      {children}
    </DragArea>
  );
}

/** While a row is held, the bar is its destinations. */
export function EmailDropBar({ held }: { held: readonly EmailEntity[] }) {
  const t = useMessages();
  const targetsOf = useMoveTargets();
  const { stateOf, foldersOf } = useEmailActions();
  const states = held.map(stateOf);
  const fixed = states.some((state) => state.fixed);
  const all = (test: (state: (typeof states)[number]) => boolean) =>
    states.length > 0 && states.every(test);

  const sizes = new Map<string, number>();
  for (const state of states) {
    const all = foldersOf(state.mailbox);
    for (const folder of all) {
      const key = `name:${folderPath(folder, all)}`;
      sizes.set(key, (sizes.get(key) ?? 0) + (folder.total ?? 0));
    }
  }
  const folders = targetsOf(held)
    .filter((target) => target.folder.startsWith('name:'))
    .sort((a, b) => (sizes.get(b.folder) ?? 0) - (sizes.get(a.folder) ?? 0))
    .slice(0, FOLDERS);

  const places: DropPlace[] = [
    { id: 'inbox', label: t.places.inbox, icon: TrayIcon, here: fixed || all((s) => s.inbox) },
    {
      id: 'archive',
      label: t.places.archive,
      icon: ArchiveIcon,
      here: fixed || all((s) => s.archived),
    },
    ...folders.map((target) => ({
      id: target.folder,
      label: target.label,
      icon: FolderSimpleIcon,
    })),
    { id: TRASH, label: t.places.trash, icon: TrashIcon, here: all((s) => s.trashed) },
  ];
  return <DropBar places={places} />;
}
