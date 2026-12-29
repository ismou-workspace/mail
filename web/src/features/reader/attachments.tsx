import {
  callEntityOperation,
  createEntity,
  entityTarget,
  useEntityProviders,
  useHasPermission,
  useUndoable,
} from '@ismou-workspace/app-react';
import {
  DRIVE_FILE_PART,
  DRIVE_ITEM_OPERATIONS,
  DRIVE_ITEM_TYPE_ID,
  DriveItemSchema,
} from '@ismou-workspace/drive-contracts';
import { IconButton, Media, Piece } from '@ismou-workspace/ui';
import { ArrowUpRightIcon, FolderSimplePlusIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { attachmentUrl, type EmailEntity } from '../emails/use-emails';
import { useFailure } from '../shell/use-failure';
import { filesOf, kindOfFile } from './attachment-files';
import { AttachmentViewer } from './attachment-viewer';

type ReaderFile = ReturnType<typeof filesOf>[number];

export function fileSize(bytes: number, locale: string): string {
  const unit = bytes < 1024 * 1024 ? 'kilobyte' : 'megabyte';
  const value = bytes / (unit === 'kilobyte' ? 1024 : 1024 * 1024);
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    maximumFractionDigits: value < 10 && unit === 'megabyte' ? 1 : 0,
  }).format(value);
}

/** Who keeps the account's files, if it may write there. */
export function useDriveProvider(): string | undefined {
  const allowed = useHasPermission(`${DRIVE_ITEM_TYPE_ID}:write`);
  const providers = useEntityProviders();
  return allowed
    ? providers?.find((one) => one.type === DRIVE_ITEM_TYPE_ID && one.provider.consented)?.provider
        .id
    : undefined;
}

/** Copies a file of an email to the top of one's own drive. */
function useSaveToDrive(email: EmailEntity) {
  const provider = useDriveProvider();
  const t = useMessages();
  const { done } = useUndoable();
  const fail = useFailure();
  /** By attachment: the page of its copy. Remembered for the visit only. */
  const [saved, setSaved] = useState<ReadonlyMap<string, string | null>>(new Map());
  const save = async (file: ReaderFile) => {
    try {
      const response = await fetch(attachmentUrl(email, file.id));
      if (!response.ok) throw new Error(response.statusText);
      const form = new FormData();
      form.append(DRIVE_FILE_PART, await response.blob(), file.name);
      const { entity } = await createEntity(
        { type: DRIVE_ITEM_TYPE_ID, providerId: provider as string, body: form },
        DriveItemSchema,
      );
      setSaved((current) => new Map(current).set(file.id, entity.url));
      done({
        message: t.reader.savedToDrive(file.name),
        undo: async () => {
          await callEntityOperation(entityTarget(entity), DRIVE_ITEM_OPERATIONS.trash);
          setSaved((current) => {
            const next = new Map(current);
            next.delete(file.id);
            return next;
          });
        },
      });
    } catch (error) {
      fail(error, t.reader.driveFailed);
    }
  };
  return { saved, save, available: provider !== undefined };
}

/** The files of an email, after its text: a card each, opened by a press, saved to Drive from it. */
export function Attachments({ email, locale }: { email: EmailEntity; locale: string }) {
  const t = useMessages();
  const files = filesOf(email);
  const { saved, save, available: drive } = useSaveToDrive(email);
  const [viewing, setViewing] = useState<string>();
  if (files.length === 0) return null;

  return (
    <section aria-label={t.reader.attachments} className="grid gap-4">
      {files.map((file) => {
        const url = saved.get(file.id);
        return (
          <Piece key={file.id}>
            <button
              type="button"
              onClick={() => setViewing(file.id)}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <Media kind={kindOfFile(file.contentType, file.name)} size={44} />
              <span className="min-w-0">
                <b className="block truncate font-medium">{file.name}</b>
                <small className="block text-grey text-small">
                  {saved.has(file.id) ? t.reader.alsoInDrive : fileSize(file.size, locale)}
                </small>
              </span>
            </button>
            {saved.has(file.id)
              ? url && (
                  <IconButton
                    icon={ArrowUpRightIcon}
                    label={t.reader.open}
                    onClick={() => window.open(url, '_blank', 'noopener')}
                  />
                )
              : drive && (
                  <IconButton
                    icon={FolderSimplePlusIcon}
                    label={t.reader.saveToDrive(file.name)}
                    onClick={() => void save(file)}
                  />
                )}
          </Piece>
        );
      })}
      {viewing && (
        <AttachmentViewer email={email} first={viewing} onClose={() => setViewing(undefined)} />
      )}
    </section>
  );
}
