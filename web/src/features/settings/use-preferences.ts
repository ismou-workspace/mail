import {
  DEFAULT_MAIL_PREFERENCES,
  MAIL_LIVE_TOPICS,
  type MailPreferences,
  type MailPreferencesInput,
} from '@ismou-workspace/mail-contracts/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchCapabilities, fetchPreferences, savePreferences } from '../../api/mail.api';

export const PREFERENCES_KEY = [MAIL_LIVE_TOPICS.preferences] as const;

/** What the account may do here: it changes with the domains (and the server's settings). */
export const CAPABILITIES_KEY = [MAIL_LIVE_TOPICS.domains, 'capabilities'] as const;

/** The account's preferences; the defaults until they load. */
export function usePreferences() {
  const query = useQuery({
    queryKey: PREFERENCES_KEY,
    queryFn: ({ signal }) => fetchPreferences(signal),
  });
  return { ...query, preferences: query.data ?? DEFAULT_MAIL_PREFERENCES };
}

export function useSavePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MailPreferencesInput) => savePreferences(input),
    onMutate: (input) => {
      queryClient.setQueryData<MailPreferences>(PREFERENCES_KEY, (current) =>
        current ? { ...current, ...input } : current,
      );
    },
    onSuccess: (saved) => queryClient.setQueryData(PREFERENCES_KEY, saved),
    onError: () => queryClient.invalidateQueries({ queryKey: PREFERENCES_KEY }),
  });
}

/** What the account may do here: administer, and on which domains it creates its addresses. */
export function useCapabilities() {
  return useQuery({
    queryKey: CAPABILITIES_KEY,
    queryFn: ({ signal }) => fetchCapabilities(signal),
  });
}

/** Whether a sender is one of a list's (an address, or `@domain` for all of a domain). */
export function senderListed(list: readonly string[], sender: string | undefined): boolean {
  if (!sender) return false;
  const address = sender.toLowerCase();
  const domain = address.slice(address.lastIndexOf('@'));
  return list.some((entry) => {
    const item = entry.toLowerCase();
    return item === address || item === domain;
  });
}
