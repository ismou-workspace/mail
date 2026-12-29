import { IconButton, Menu } from '@ismou-workspace/ui';
import { DotsThreeIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { useMailFolders } from '../actions/use-folders';
import { mailboxOfKey, useMailboxAbilities, useMailboxes } from '../mailboxes/use-mailboxes';
import { useMailLocation } from '../places/use-mail-location';
import { FolderNameDialog } from './folder-dialogs';
import { commonFolders } from './folder-paths';
import { useFolderChanges } from './use-folder-changes';

/** The folder one has gone into: its actions under three dots, when one may manage it. */
export function FolderActions({ path }: { path: string }) {
  const t = useMessages();
  const data = useMailboxes();
  const { mailboxKey } = useMailLocation();
  const abilitiesOf = useMailboxAbilities();
  const foldersOf = useMailFolders(data.mailboxes);
  const changes = useFolderChanges();
  const [renaming, setRenaming] = useState(false);
  const chosen = mailboxOfKey(data.mailboxes, mailboxKey);
  const listed = chosen ? [chosen] : data.mailboxes;
  const common = commonFolders(listed.map((mailbox) => ({ mailbox, folders: foldersOf(mailbox) })));
  const folder = common.find((one) => one.path.toLowerCase() === path.toLowerCase());
  // Only a folder every mailbox holding it lets one manage.
  if (
    !folder?.in.every(
      ({ mailbox }) => mailbox.data.capabilities.manageFolders && abilitiesOf(mailbox).write,
    )
  ) {
    return null;
  }

  return (
    <>
      <Menu
        align="end"
        items={[
          { id: 'rename', label: t.folders.renameAction, onSelect: () => setRenaming(true) },
          {
            id: 'delete',
            label: t.common.delete,
            danger: true,
            onSelect: () => void changes.remove(folder),
          },
        ]}
        trigger={
          <IconButton icon={DotsThreeIcon} weight="bold" label={t.common.actionsFor(path)} />
        }
      />
      {renaming && (
        <FolderNameDialog
          folder={folder}
          folders={common}
          onClose={() => setRenaming(false)}
          onSubmit={(name) => void changes.rename(folder, name)}
        />
      )}
    </>
  );
}
