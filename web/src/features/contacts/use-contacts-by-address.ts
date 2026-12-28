import { useEntities, useHasPermission } from '@ismou-workspace/app-react';
import { CONTACT_TYPE_ID, ContactSchema } from '@ismou-workspace/contacts-contracts';
import type { Entity } from '@ismou-workspace/contracts';
import { useMemo } from 'react';
import type { z } from 'zod';

export type ContactEntity = Entity<z.output<typeof ContactSchema>>;

const EMPTY: ReadonlyMap<string, ContactEntity> = new Map();

/** The contacts by their addresses (lower case): a sender's face, and their page. */
export function useContactsByAddress(): ReadonlyMap<string, ContactEntity> {
  const allowed = useHasPermission(`${CONTACT_TYPE_ID}:read`);
  const { data } = useEntities(CONTACT_TYPE_ID, ContactSchema, {}, { enabled: allowed });
  return useMemo(() => {
    if (!data) return EMPTY;
    return new Map(
      data.entities.flatMap((contact) =>
        contact.data.emails.map((email) => [email.address.toLowerCase(), contact] as const),
      ),
    );
  }, [data]);
}

/** The face of an address: the contact's photo, else one drawn from the address. */
export function faceOf(
  contacts: ReadonlyMap<string, ContactEntity>,
  address: string,
): { photo?: string; seed: string } {
  const avatar = contacts.get(address.toLowerCase())?.data.avatar;
  if (avatar?.kind === 'file') return { photo: avatar.url, seed: address };
  return { seed: avatar?.seed ?? address.toLowerCase() };
}
