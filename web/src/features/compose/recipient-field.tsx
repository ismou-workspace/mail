import { listEntities, useHasPermission } from '@ismou-workspace/app-react';
import { CONTACT_TYPE_ID, ContactSchema } from '@ismou-workspace/contacts-contracts';
import type { MailAddress } from '@ismou-workspace/mail-contracts';
import { List, RecipientField as RecipientInput, Row } from '@ismou-workspace/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useState,
} from 'react';
import { useMessages } from '../../translations';
import { type EmailEntity, emailQueryKeys } from '../emails/use-emails';
import { entriesOf } from './compose';
import { displayName, formatRecipient, parseRecipients, sameAddress } from './recipients';

/** How many people are proposed. */
const PROPOSED = 8;

/** Whom the emails of the lists loaded were written to or came from. */
function useRecentPeople(): () => MailAddress[] {
  const queryClient = useQueryClient();
  return () =>
    queryClient
      .getQueriesData<{ pages?: { entities: EmailEntity[] }[] }>({
        queryKey: emailQueryKeys.scopes,
      })
      .flatMap(([, data]) => data?.pages?.flatMap((page) => page.entities) ?? [])
      .flatMap(({ data }) => [...data.to, ...data.cc, ...(data.from ? [data.from] : [])]);
}

/** Who matches what is typed: the contacts first, then the people of the lists. */
function useProposals(typed: string, taken: readonly string[]): MailAddress[] {
  const readable = useHasPermission(`${CONTACT_TYPE_ID}:read`);
  const recent = useRecentPeople();
  const search = typed.trim();
  const { data } = useQuery({
    queryKey: ['mail-recipients', search],
    queryFn: ({ signal }) =>
      listEntities(CONTACT_TYPE_ID, ContactSchema, { params: { search } }, signal),
    enabled: readable && search.length > 0,
    staleTime: 5 * 60_000,
  });
  if (!search) return [];
  const words = search.toLowerCase();
  const contacts = (data?.entities ?? []).flatMap((contact) => {
    const name = `${contact.data.firstName} ${contact.data.lastName}`.trim() || null;
    return contact.data.emails.map(({ address }) => ({ address, name }));
  });
  const seen = new Set<string>();
  const used = taken.flatMap((entry) => parseRecipients(entry).addresses);
  return [
    ...contacts,
    ...recent().filter((one) => `${one.name ?? ''} ${one.address}`.toLowerCase().includes(words)),
  ]
    .filter((one) => {
      const key = one.address.toLowerCase();
      if (seen.has(key) || used.some((known) => sameAddress(known.address, key))) return false;
      seen.add(key);
      return true;
    })
    .slice(0, PROPOSED);
}

export interface RecipientFieldProps {
  label: string;
  value: readonly string[];
  onChange: (entries: string[]) => void;
  /** Says no more can be added. */
  onFull?: () => void;
  max?: number;
  help?: string | undefined;
  /** What is wrong with the field, under it: a red field. */
  error?: string | undefined;
  autoFocus?: boolean;
}

/**
 * People written to: a chip each inside the field, proposed as their name is typed; a pasted list
 * splits into them. The shared field draws it; its error is under it.
 */
export function RecipientField({
  label,
  value,
  onChange,
  onFull,
  max,
  help,
  error,
  autoFocus = false,
}: RecipientFieldProps) {
  const t = useMessages();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const proposals = useProposals(typed, value);

  useEffect(() => {
    if (autoFocus) document.getElementById(id)?.focus();
  }, [autoFocus, id]);

  const add = (added: readonly string[]) => {
    const next = [...value];
    for (const entry of added) {
      const [address] = parseRecipients(entry).addresses;
      const known = next.some((one) => {
        const [other] = parseRecipients(one).addresses;
        return address && other ? sameAddress(address.address, other.address) : one === entry;
      });
      if (known) continue;
      if (max !== undefined && next.length >= max) {
        onFull?.();
        break;
      }
      next.push(entry);
    }
    setTyped('');
    setActive(0);
    if (next.length !== value.length) onChange(next);
  };
  const keep = () => {
    if (typed.trim()) add(entriesOf(typed));
  };
  /** Enter or a comma: the proposal chosen, else what is written. */
  const commit = (text: string) => {
    const chosen = proposals[active];
    if (chosen) add([formatRecipient(chosen)]);
    else add(entriesOf(text));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (proposals.length === 0) return;
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((active + by + proposals.length) % proposals.length);
    } else if (event.key === 'Tab') keep();
    else if (event.key === 'Backspace' && !typed && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget as Element | null)?.closest?.('[data-proposals]')) keep();
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const pasted = entriesOf(event.clipboardData.getData('text'));
    if (pasted.length < 2) return;
    event.preventDefault();
    add(pasted);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the field's keys, its paste and its leaving.
    <div className="grid gap-2" onKeyDown={onKeyDown} onBlur={onBlur} onPaste={onPaste}>
      <RecipientInput
        id={id}
        label={label}
        help={help}
        error={error}
        placeholder={t.compose.recipientHint}
        recipients={value.map((entry) => {
          const [person] = parseRecipients(entry).addresses;
          return { id: entry, label: person ? displayName(person) : entry };
        })}
        onRemove={(entry) => onChange(value.filter((one) => one !== entry))}
        value={typed}
        onValueChange={(text) => {
          setTyped(text);
          setActive(0);
        }}
        onCommit={commit}
      />
      {proposals.length > 0 && (
        <div data-proposals>
          <List>
            {proposals.map((person, at) => (
              <Row
                key={person.address}
                media={{ person: { name: displayName(person) } }}
                title={displayName(person)}
                detail={person.address}
                current={at === active}
                onOpen={() => add([formatRecipient(person)])}
              />
            ))}
          </List>
        </div>
      )}
    </div>
  );
}
