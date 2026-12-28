import {
  entityKey,
  PageActionError,
  usePageAction,
  usePageCommands,
  usePageContext,
} from '@ismou-workspace/app-react';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useComposer } from '../compose/compose-context';
import type { EmailEntity } from '../emails/use-emails';
import { pathOfPlace } from '../places/places';
import { useEmailActions } from './use-email-actions';

/** How many rows the bar is told of. */
const TOLD = 20;

const OpenEmail = z.object({
  email: z.string().describe('The id of the email, or its subject.'),
});
const ShowPlace = z.object({
  place: z.enum(['inbox', 'starred', 'sent', 'folders', 'drafts', 'archive', 'spam', 'trash']),
  mailbox: z.string().optional().describe('The address of one mailbox.'),
  search: z.string().optional().describe('Words to look for.'),
});
const WriteEmail = z.object({
  to: z.string().optional(),
  cc: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().optional(),
});

/** What Artemis is told of the mail shown, and what it may do on this page. Never bodies. */
export function useMailPage({
  place,
  search,
  emails,
  open,
  mailboxes,
  show,
}: {
  place: string;
  search: string;
  emails: readonly EmailEntity[];
  open: EmailEntity | undefined;
  mailboxes: readonly { data: { address: string }; key: string }[];
  show: (email: EmailEntity) => void;
}) {
  const t = useMessages();
  const navigate = useNavigate();
  const composer = useComposer();
  const { apply } = useEmailActions();
  const told = open
    ? [open, ...emails.filter((email) => entityKey(email) !== entityKey(open))]
    : emails;

  usePageContext({
    title: place,
    description: search ? `Search: ${search}` : '',
    entities: told.slice(0, TOLD).map((email) => ({
      type: email.type,
      providerId: email.providerId,
      ownerId: email.ownerId,
      id: email.id,
      via: email.access.via,
      title: email.data.subject || t.list.noSubject,
      selected: open !== undefined && entityKey(email) === entityKey(open),
    })),
  });

  usePageAction({
    name: 'open_email',
    description: 'Opens one of the emails shown.',
    input: OpenEmail,
    run: ({ email }) => {
      const wanted = email.trim().toLowerCase();
      const found = emails.find(
        (one) => one.id === email || one.data.subject.toLowerCase() === wanted,
      );
      if (!found) throw new PageActionError(`No email "${email}" is shown.`);
      show(found);
      return { opened: found.data.subject };
    },
  });
  usePageAction({
    name: 'show_place',
    description: 'Shows a folder, one mailbox, or what a search finds.',
    input: ShowPlace,
    run: ({ place: next, mailbox, search: words }) => {
      const found = mailbox
        ? mailboxes.find((one) => one.data.address.toLowerCase() === mailbox.toLowerCase())
        : undefined;
      if (mailbox && !found) throw new PageActionError(`No mailbox "${mailbox}".`);
      const params = new URLSearchParams();
      if (found) params.set(MAIL_WEB_PARAMS.mailbox, found.key);
      if (words) params.set(MAIL_WEB_PARAMS.search, words);
      const path = words
        ? MAIL_WEB_PATHS.search
        : next === 'folders'
          ? MAIL_WEB_PATHS.folders
          : pathOfPlace({ id: next } as Parameters<typeof pathOfPlace>[0]);
      navigate(params.size ? `${path}?${params}` : path);
    },
  });
  usePageAction({
    name: 'write_email',
    description: 'Opens a new email, filled in. The person sends it themselves.',
    input: WriteEmail,
    run: (input) => composer.open({ kind: 'new', ...input }),
  });

  const unread = emails.some((email) => email.data.unread);
  usePageCommands([
    ...(unread
      ? [
          {
            name: 'mark_all_read',
            icon: 'check' as const,
            label: t.display.markAll,
            run: () => void apply(emails, { action: 'read' }),
          },
        ]
      : []),
  ]);
}
