import { entityKey, listEntities } from '@ismou-workspace/app-react';
import {
  MESSAGE_LIST_PARAMS,
  MESSAGE_TYPE_ID,
  MessageSchema,
} from '@ismou-workspace/mail-contracts';
import { IconMark, SearchPalette, type SearchPaletteGroup } from '@ismou-workspace/ui';
import { EnvelopeSimpleIcon } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useDebounce } from 'use-debounce';
import { useMessages } from '../../translations';
import { displayName } from '../composer/recipients';
import { useMailDates } from '../messages/use-mail-dates';
import { useMailLocation } from '../messages/use-mail-location';

const SEARCH_DEBOUNCE_MS = 250;
const RESULTS = 8;

/**
 * The search across the mail, in the sidebar (⌘K / Ctrl K): the messages of every mailbox
 * matching the query. A message opens beside the list; "See all results" lists them all.
 */
export function MailSearchPalette() {
  const t = useMessages().search;
  const navigate = useNavigate();
  const location = useMailLocation();
  const dates = useMailDates();
  const [query, setQuery] = useState('');
  const [settled] = useDebounce(query.trim(), SEARCH_DEBOUNCE_MS);
  const results = useQuery({
    queryKey: ['mail', 'palette', settled],
    queryFn: ({ signal }) =>
      listEntities(
        MESSAGE_TYPE_ID,
        MessageSchema,
        {
          params: {
            [MESSAGE_LIST_PARAMS.search]: settled,
            [MESSAGE_LIST_PARAMS.limit]: String(RESULTS),
          },
        },
        signal,
      ),
    enabled: settled.length > 0,
    placeholderData: keepPreviousData,
  });

  const messages = settled
    ? [...(results.data?.entities ?? [])]
        .sort((a, b) => b.data.date.localeCompare(a.data.date))
        .slice(0, RESULTS)
    : [];
  const groups: SearchPaletteGroup[] = [
    {
      id: 'messages',
      label: t.messages,
      items: messages.map((message) => ({
        id: entityKey(message),
        title: message.data.subject || t.noSubject,
        media: (
          <IconMark>
            <EnvelopeSimpleIcon />
          </IconMark>
        ),
        details: [displayName(message.data.from), dates.short(message.data.date)],
        onSelect: () => navigate(location.messageTo(message)),
      })),
    },
  ];

  return (
    <SearchPalette
      query={query}
      onQueryChange={setQuery}
      placeholder={t.placeholder}
      groups={groups}
      loading={results.isFetching}
      failed={results.isError}
      onSeeAll={(searched) => location.setSearch(searched)}
    />
  );
}
