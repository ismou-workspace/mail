import {
  AssistantActionError,
  entityKey,
  useAssistantAction,
  useAssistantContext,
} from '@ismou-workspace/app-react';
import type { PageEntity } from '@ismou-workspace/contracts';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { displayName } from '../composer/recipients';
import type { EmailEntity } from '../emails/use-emails';
import { useMailLocation } from '../emails/use-mail-location';

const OpenEmailInput = z.object({
  providerId: z.string().min(1),
  ownerId: z.string().min(1),
  id: z.string().min(1),
});

const SearchInput = z.object({
  /** Words and operators (`from:`, `to:`, `subject:`, `has:attachment`, `is:unread`...). */
  query: z.string().trim().max(500),
});

/**
 * Tells the platform's assistant what the list shows (the folder or the search, its emails,
 * the one open) and lets it open an email and search the mail.
 */
export function useMailAssistant({
  title,
  emails,
  folder,
}: {
  title: string;
  /** The emails listed, newest first; `undefined` while loading. */
  emails: readonly EmailEntity[] | undefined;
  folder: string;
}) {
  const navigate = useNavigate();
  const location = useMailLocation();
  const listed = emails ?? [];
  const openKey =
    location.open &&
    entityKey({
      providerId: location.open.providerId,
      ownerId: location.open.ownerId,
      id: location.open.emailId,
    });

  const description = [
    location.search
      ? `The emails matching "${location.search}", in every folder but the trash and the spam.`
      : `The emails of the folder "${folder}"${location.mailboxKey ? '' : ' of every mailbox'}, newest first.`,
    emails === undefined ? 'They are loading.' : `${listed.length} emails listed.`,
  ].join(' ');

  useAssistantContext({
    title,
    description,
    entities: listed.slice(0, 50).map(
      (email): PageEntity => ({
        type: email.type,
        providerId: email.providerId,
        ownerId: email.ownerId,
        id: email.id,
        via: email.access.via,
        title: `${email.data.subject || '(no subject)'} — ${displayName(email.data.from)}`,
        selected: entityKey(email) === openKey,
      }),
    ),
  });

  useAssistantAction({
    name: 'open_email',
    description: 'Opens an email of the list in the reader beside it.',
    input: OpenEmailInput,
    run: (ref) => {
      const email = listed.find((candidate) => entityKey(candidate) === entityKey(ref));
      if (!email) throw new AssistantActionError('No such email in the list.');
      navigate(location.emailTo(email));
      return { opened: email.data.subject };
    },
  });

  useAssistantAction({
    name: 'search_mail',
    description:
      'Lists the emails matching a search: words, and operators such as from:, to:, subject:, has:attachment, is:unread, is:flagged, before:YYYY-MM-DD, after:YYYY-MM-DD. An empty query goes back to the folder.',
    input: SearchInput,
    run: ({ query }) => {
      location.setSearch(query);
      return { searched: query };
    },
  });
}
