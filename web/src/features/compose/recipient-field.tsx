import { listEntities, useHasPermission } from '@ismou-workspace/app-react';
import { CONTACT_TYPE_ID, ContactSchema } from '@ismou-workspace/contacts-contracts';
import type { MailAddress } from '@ismou-workspace/mail-contracts';
import { Avatar, IconButton, List, Row } from '@ismou-workspace/ui';
import { XIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useId, useState } from 'react';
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
  autoFocus?: boolean;
}

/** People written to: a pill each, proposed as their name is typed. A wrong address stays red. */
export function RecipientField({
  label,
  value,
  onChange,
  onFull,
  max,
  help,
  autoFocus = false,
}: RecipientFieldProps) {
  const t = useMessages();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const proposals = useProposals(typed, value);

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

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const chosen = proposals[active];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (proposals.length === 0) return;
      event.preventDefault();
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((active + by + proposals.length) % proposals.length);
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      if (!typed.trim()) return;
      event.preventDefault();
      if (chosen) add([formatRecipient(chosen)]);
      else keep();
    } else if (event.key === ',' || event.key === ';') {
      event.preventDefault();
      keep();
    } else if (event.key === 'Tab') keep();
    else if (event.key === 'Backspace' && !typed && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <div className="flex min-h-11 flex-wrap items-center gap-1 rounded-control border border-edge px-2 py-1 focus-within:border-ink focus-within:shadow-halo">
        {value.map((entry) => {
          const [person] = parseRecipients(entry).addresses;
          const name = person ? displayName(person) : entry;
          return (
            <span
              key={entry}
              className={`inline-flex min-w-0 items-center gap-1 rounded-full pl-1 ${
                person ? 'bg-mist' : 'bg-coral-soft pl-3 text-coral-ink'
              }`}
              title={entry}
            >
              {person && <Avatar name={name} size={24} />}
              <span className="truncate">{name}</span>
              <IconButton
                icon={XIcon}
                label={t.compose.removeRecipient(name)}
                onClick={() => onChange(value.filter((one) => one !== entry))}
              />
            </span>
          );
        })}
        <input
          id={id}
          // biome-ignore lint/a11y/noAutofocus: a new email is written from its recipients.
          autoFocus={autoFocus}
          placeholder={t.compose.recipientHint}
          value={typed}
          autoComplete="off"
          inputMode="email"
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onBlur={(event) => {
            if (!event.relatedTarget?.closest('[data-proposals]')) keep();
          }}
          onPaste={(event) => {
            const pasted = entriesOf(event.clipboardData.getData('text'));
            if (pasted.length < 2) return;
            event.preventDefault();
            add(pasted);
          }}
          onKeyDown={onKeyDown}
          className="h-9 min-w-40 flex-1 bg-transparent outline-none"
        />
      </div>
      {help && <small className="text-grey text-small">{help}</small>}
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
