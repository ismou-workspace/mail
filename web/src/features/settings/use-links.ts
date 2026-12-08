import { entityQueryKeys, invalidateEntities } from '@ismou-workspace/app-react';
import { MAILBOX_TYPE_ID } from '@ismou-workspace/mail-contracts';
import type { MailLinkInput } from '@ismou-workspace/mail-contracts/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createLink, deleteLink, fetchLinks, updateLink } from '../../api/mail.api';

/** Linked mailboxes are mailboxes: fresh again as they change. */
export const LINKS_KEY = [...entityQueryKeys.lists(MAILBOX_TYPE_ID), 'links'] as const;

/** The account's mailboxes linked over IMAP and SMTP. */
export function useLinks() {
  return useQuery({ queryKey: LINKS_KEY, queryFn: ({ signal }) => fetchLinks(signal) });
}

function useLinkChange<Input>(run: (input: Input) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    // The links among them.
    onSuccess: () => invalidateEntities(queryClient, MAILBOX_TYPE_ID),
  });
}

export function useSaveLink() {
  return useLinkChange(({ linkId, input }: { linkId: string | null; input: MailLinkInput }) =>
    linkId ? updateLink(linkId, input) : createLink(input),
  );
}

export function useDeleteLink() {
  return useLinkChange((linkId: string) => deleteLink(linkId));
}
