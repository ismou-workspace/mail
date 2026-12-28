import { useUndoable } from '@ismou-workspace/app-react';
import {
  DEFAULT_MAIL_PREFERENCES,
  MAIL_LIVE_TOPICS,
  type MailPreferencesChange,
} from '@ismou-workspace/mail-contracts/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { changePreferences, fetchPreferences } from '../../api/mail.api';
import { useFailure } from '../shell/use-failure';

export const PREFERENCES_KEY = [MAIL_LIVE_TOPICS.preferences] as const;

export function useMailPreferences() {
  const query = useQuery({
    queryKey: PREFERENCES_KEY,
    queryFn: ({ signal }) => fetchPreferences(signal),
  });
  return query.data ?? DEFAULT_MAIL_PREFERENCES;
}

/** The lists the reader changes itself: senders whose pictures show, and blocked senders. */
export function useChangePreferences() {
  const queryClient = useQueryClient();
  const fail = useFailure();
  const { done } = useUndoable();
  return useCallback(
    async (
      change: MailPreferencesChange,
      said?: { message: string; back: MailPreferencesChange },
    ) => {
      const save = async (next: MailPreferencesChange) => {
        queryClient.setQueryData(PREFERENCES_KEY, await changePreferences(next));
      };
      try {
        await save(change);
        if (said) done({ message: said.message, undo: () => save(said.back) });
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    [queryClient, done, fail],
  );
}
