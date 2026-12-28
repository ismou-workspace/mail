import type { SettingsAction, SettingsField } from '@ismou-workspace/contracts';
import type { Words } from '../../translations';
import { isPostmasterAddress, type MailboxService } from '../mailboxes/mailbox.service';
import { formAction, refuse, textOf } from './common';

/*
 * A new address, wherever one is made: its form and what it must be.
 */

/** What may stand before the `@` (the common letters of RFC 5321). */
const LOCAL_PART = /^[a-z0-9!#$%&'*+\-/=?^_`{|}~]+(\.[a-z0-9!#$%&'*+\-/=?^_`{|}~]+)*$/;

interface Domain {
  name: string;
}

export function addressFields(
  words: Words,
  domains: readonly Domain[],
  selected?: string,
): SettingsField[] {
  return [
    { kind: 'text', id: 'local', label: words.address.local, value: '', required: true },
    {
      kind: 'choice',
      id: 'domain',
      label: words.address.domain,
      value: selected ?? domains[0]?.name ?? null,
      options: domains.map(({ name }) => ({ value: name, label: `@${name}` })),
      required: true,
    },
    { kind: 'text', id: 'name', label: words.address.displayName, value: '' },
  ];
}

export function addressAction(
  words: Words,
  domains: readonly Domain[],
  { selected, disabled }: { selected?: string; disabled?: string } = {},
): SettingsAction {
  return formAction(
    { id: 'create-address', label: words.address.add, icon: 'plus', disabled },
    addressFields(words, domains, selected),
    { submit: words.address.create },
  );
}

/** The address the form asks for, free and on one of `domains`, and its display name. */
export function addressOf(
  words: Words,
  mailboxes: MailboxService,
  domains: readonly Domain[],
  input: Record<string, unknown>,
): { address: string; name: string | null } {
  const local = textOf(input, 'local').toLowerCase();
  if (local.length > 64 || !LOCAL_PART.test(local)) throw refuse('local', words.address.enterLocal);
  const domain = domains.find(({ name }) => name === textOf(input, 'domain'));
  if (!domain) throw refuse('domain', words.address.noDomain);
  const address = `${local}@${domain.name}`;
  if (isPostmasterAddress(address)) throw refuse('local', words.address.reserved);
  if (mailboxes.hostedOf(address)) throw refuse('local', words.address.taken);
  return { address, name: textOf(input, 'name') || null };
}
