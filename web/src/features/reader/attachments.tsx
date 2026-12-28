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
import { Button, IconButton, List, Row } from '@ismou-workspace/ui';
import { DownloadSimpleIcon, FolderSimplePlusIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { attachmentUrl, type EmailEntity } from '../emails/use-emails';
import { useFailure } from '../shell/use-failure';
import { download, downloadAll, filesOf, kindOfFile } from './attachment-files';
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

/** The files of an email: viewed, downloaded, saved to Drive. */
export function Attachments({ email, locale }: { email: EmailEntity; locale: string }) {
  const t = useMessages();
  const files = filesOf(email);
  const { saved, save, available: drive } = useSaveToDrive(email);
  const [viewing, setViewing] = useState<string>();
  if (files.length === 0) return null;

  return (
    <section aria-label={t.reader.attachments}>
      <List>
        {files.map((file) => {
          const url = saved.get(file.id);
          return (
            <Row
              key={file.id}
              media={{ kind: kindOfFile(file.contentType, file.name) }}
              title={file.name}
              detail={
                saved.has(file.id) ? (
                  <>
                    {t.reader.alsoInDrive}
                    {url && (
                      <a href={url} className="relative ml-2 underline">
                        {t.reader.open}
                      </a>
                    )}
                  </>
                ) : (
                  fileSize(file.size, locale)
                )
              }
              onOpen={() => setViewing(file.id)}
              actions={
                <>
                  <IconButton
                    icon={DownloadSimpleIcon}
                    label={t.reader.downloadFile(file.name)}
                    onClick={() => download(attachmentUrl(email, file.id), file.name)}
                  />
                  {drive && !saved.has(file.id) && (
                    <IconButton
                      icon={FolderSimplePlusIcon}
                      label={t.reader.saveToDrive(file.name)}
                      onClick={() => void save(file)}
                    />
                  )}
                </>
              }
            />
          );
        })}
      </List>
      {files.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="small" icon={DownloadSimpleIcon} onClick={() => downloadAll(email)}>
            {t.reader.downloadAll}
          </Button>
          {drive && (
            <Button
              size="small"
              icon={FolderSimplePlusIcon}
              onClick={async () => {
                for (const file of files) if (!saved.has(file.id)) await save(file);
              }}
            >
              {t.reader.saveAll}
            </Button>
          )}
        </div>
      )}
      {viewing && (
        <AttachmentViewer email={email} first={viewing} onClose={() => setViewing(undefined)} />
      )}
    </section>
  );
}
