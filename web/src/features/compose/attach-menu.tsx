import {
  EntityPickerDialog,
  entityTarget,
  listEntities,
  useHasPermission,
} from '@ismou-workspace/app-react';
import { DRIVE_ITEM_TYPE_ID, DriveItemSchema } from '@ismou-workspace/drive-contracts';
import { Button, Menu, type MenuItem } from '@ismou-workspace/ui';
import {
  CloudIcon,
  DeviceMobileIcon,
  MagnifyingGlassIcon,
  PaperclipIcon,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useMessages } from '../../translations';
import type { DriveFile } from './drive-attachments';

const RECENT = 5;

/** Where files come from: this device, or Drive. */
export function AttachMenu({
  onDevice,
  onDrive,
}: {
  onDevice: () => void;
  onDrive: (files: DriveFile[]) => void;
}) {
  const t = useMessages();
  const drive = useHasPermission(`${DRIVE_ITEM_TYPE_ID}:read`);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const recent = useQuery({
    queryKey: ['mail-recent-files'],
    queryFn: ({ signal }) =>
      listEntities(
        DRIVE_ITEM_TYPE_ID,
        DriveItemSchema,
        { params: { files: 'true', limit: String(RECENT) } },
        signal,
      ),
    enabled: drive && open,
  });

  const items: MenuItem[] = [
    { id: 'device', label: t.compose.fromDevice, icon: DeviceMobileIcon, onSelect: onDevice },
    ...(drive
      ? [
          {
            id: 'drive',
            label: t.compose.fromDrive,
            icon: CloudIcon,
            items: [
              ...(recent.data?.entities ?? []).slice(0, RECENT).map((file) => ({
                id: file.id,
                label: file.data.name,
                onSelect: () => onDrive([{ target: entityTarget(file), name: file.data.name }]),
              })),
              {
                id: 'choose',
                label: t.compose.chooseInDrive,
                icon: MagnifyingGlassIcon,
                onSelect: () => setPicking(true),
              },
            ],
          },
        ]
      : []),
  ];

  return (
    <>
      <Menu
        items={items}
        onOpenChange={setOpen}
        trigger={
          <Button size="small" icon={PaperclipIcon}>
            {t.compose.attach}
          </Button>
        }
      />
      <EntityPickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        title={t.compose.chooseInDrive}
        types={[DRIVE_ITEM_TYPE_ID]}
        filter={(entity) => (entity.data as { kind?: string }).kind === 'file'}
        multiple
        onPick={(picked) => onDrive(picked.map((one) => ({ target: one, name: one.title })))}
      />
    </>
  );
}
