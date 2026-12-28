import {
  createEntity,
  type EntityTarget,
  entityOperationUrl,
  entityTarget,
  relayed,
} from '@ismou-workspace/app-react';
import {
  type Account,
  CORE_API_PATHS,
  DirectoryAccountListSchema,
  EntitySharingSchema,
  fillPath,
  formatDirectoryQuery,
} from '@ismou-workspace/contracts';
import {
  DRIVE_FILE_PART,
  DRIVE_ITEM_OPERATIONS,
  DRIVE_ITEM_TYPE_ID,
  DriveItemSchema,
} from '@ismou-workspace/drive-contracts';
import { fetchJson } from '@ismou-workspace/web-kit';

/** A file of a drive, as the composer picks it. */
export interface DriveFile {
  target: EntityTarget;
  name: string;
}

/** A Drive file as a copy to attach. */
export async function copyOfDriveFile({ target, name }: DriveFile): Promise<File> {
  const response = await fetch(entityOperationUrl(target, DRIVE_ITEM_OPERATIONS.content));
  if (!response.ok) throw new Error(response.statusText);
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type });
}

export async function uploadToDrive(providerId: string, file: File) {
  const form = new FormData();
  form.append(DRIVE_FILE_PART, file, file.name);
  const { entity } = await createEntity(
    { type: DRIVE_ITEM_TYPE_ID, providerId, body: form },
    DriveItemSchema,
  );
  return { target: entityTarget(entity), name: entity.data.name, url: entity.url };
}

export type LinkedFile = Awaited<ReturnType<typeof uploadToDrive>>;

/** The accounts of the platform among these addresses, by address (lowercase). */
export async function accountsOf(addresses: readonly string[]): Promise<Map<string, Account>> {
  const found = new Map<string, Account>();
  await Promise.all(
    addresses.map(async (address) => {
      const wanted = address.toLowerCase();
      const { accounts } = await fetchJson(
        `${relayed(CORE_API_PATHS.directory)}?${formatDirectoryQuery({ search: wanted })}`,
        DirectoryAccountListSchema,
      );
      const account = accounts.find((one) => one.email.toLowerCase() === wanted);
      if (account) found.set(wanted, account);
    }),
  );
  return found;
}

/** Lets an account read a file of one's drive. */
export function shareToRead(target: EntityTarget, accountId: string) {
  const { type, providerId, ownerId, id } = target;
  return fetchJson(
    relayed(
      fillPath(CORE_API_PATHS.entityShare, { type, providerId, ownerId, entityId: id, accountId }),
    ),
    EntitySharingSchema,
    { method: 'PUT', body: { permissions: ['read'] } },
  );
}
