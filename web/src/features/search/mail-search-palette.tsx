import { entityKey, listEntities } from '@ismou-workspace/app-react';
import { EMAIL_LIST_PARAMS, EMAIL_TYPE_ID, EmailSchema } from '@ismou-workspace/mail-contracts';
import { IconMark, SearchPalette, type SearchPaletteGroup } from '@ismou-workspace/ui';
import { EnvelopeSimpleIcon } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useDebounce } from 'use-debounce';
import { useMessages } from '../../translations';
import { displayName } from '../composer/recipients';
import { emailQueryKeys } from '../emails/use-emails';
import { useMailDates } from '../emails/use-mail-dates';
import { useMailLocation } from '../emails/use-mail-location';

const SEARCH_DEBOUNCE_MS = 250;
const RESULTS = 8;

/**
 * The search across the mail, in the sidebar (⌘K / Ctrl K): the emails of every mailbox
 * matching the query. An email opens beside the list; "See all results" lists them all.
 */
export function MailSearchPalette() {
  const t = useMessages().search;
  const navigate = useNavigate();
  const location = useMailLocation();
  const dates = useMailDates();
  const [query, setQuery] = useState('');
  const [settled] = useDebounce(query.trim(), SEARCH_DEBOUNCE_MS);
  const results = useQuery({
    queryKey: emailQueryKeys.palette(settled),
    queryFn: ({ signal }) =>
      listEntities(
        EMAIL_TYPE_ID,
        EmailSchema,
        {
          params: {
            [EMAIL_LIST_PARAMS.search]: settled,
            [EMAIL_LIST_PARAMS.limit]: String(RESULTS),
          },
        },
        signal,
      ),
    enabled: settled.length > 0,
    placeholderData: keepPreviousData,
  });

  const emails = settled
    ? [...(results.data?.entities ?? [])]
        .sort((a, b) => b.data.date.localeCompare(a.data.date))
        .slice(0, RESULTS)
    : [];
  const groups: SearchPaletteGroup[] = [
    {
      id: 'emails',
      label: t.emails,
      items: emails.map((email) => ({
        id: entityKey(email),
        title: email.data.subject || t.noSubject,
        media: (
          <IconMark>
            <EnvelopeSimpleIcon />
          </IconMark>
        ),
        details: [displayName(email.data.from), dates.short(email.data.date)],
        onSelect: () => navigate(location.emailTo(email)),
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
