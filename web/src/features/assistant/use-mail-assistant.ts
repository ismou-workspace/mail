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
import { useMailLocation } from '../messages/use-mail-location';
import type { MessageEntity } from '../messages/use-messages';

const OpenMessageInput = z.object({
  providerId: z.string().min(1),
  ownerId: z.string().min(1),
  id: z.string().min(1),
});

const SearchInput = z.object({
  /** Words and operators (`from:`, `to:`, `subject:`, `has:attachment`, `is:unread`...). */
  query: z.string().trim().max(500),
});

/**
 * Tells the platform's assistant what the list shows (the folder or the search, its messages,
 * the one open) and lets it open a message and search the mail.
 */
export function useMailAssistant({
  title,
  messages,
  folder,
}: {
  title: string;
  /** The messages listed, newest first; `undefined` while loading. */
  messages: readonly MessageEntity[] | undefined;
  folder: string;
}) {
  const navigate = useNavigate();
  const location = useMailLocation();
  const listed = messages ?? [];
  const openKey =
    location.open &&
    entityKey({
      providerId: location.open.providerId,
      ownerId: location.open.ownerId,
      id: location.open.messageId,
    });

  const description = [
    location.search
      ? `The messages matching "${location.search}", in every folder but the trash and the spam.`
      : `The messages of the folder "${folder}"${location.mailboxKey ? '' : ' of every mailbox'}, newest first.`,
    messages === undefined ? 'They are loading.' : `${listed.length} messages listed.`,
  ].join(' ');

  useAssistantContext({
    title,
    description,
    entities: listed.slice(0, 50).map(
      (message): PageEntity => ({
        type: message.type,
        providerId: message.providerId,
        ownerId: message.ownerId,
        id: message.id,
        via: message.access.via,
        title: `${message.data.subject || '(no subject)'} — ${displayName(message.data.from)}`,
        selected: entityKey(message) === openKey,
      }),
    ),
  });

  useAssistantAction({
    name: 'open_message',
    description: 'Opens a message of the list in the reader beside it.',
    input: OpenMessageInput,
    run: (ref) => {
      const message = listed.find((candidate) => entityKey(candidate) === entityKey(ref));
      if (!message) throw new AssistantActionError('No such message in the list.');
      navigate(location.messageTo(message));
      return { opened: message.data.subject };
    },
  });

  useAssistantAction({
    name: 'search_mail',
    description:
      'Lists the messages matching a search: words, and operators such as from:, to:, subject:, has:attachment, is:unread, is:flagged, before:YYYY-MM-DD, after:YYYY-MM-DD. An empty query goes back to the folder.',
    input: SearchInput,
    run: ({ query }) => {
      location.setSearch(query);
      return { searched: query };
    },
  });
}
