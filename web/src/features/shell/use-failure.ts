import { useUndoable } from '@ismou-workspace/app-react';
import { useCallback } from 'react';
import { useMessages } from '../../translations';

/** Says a write failed, and why; with `retry`, offers to do it again. */
export function useFailure() {
  const t = useMessages();
  const { done } = useUndoable();
  return useCallback(
    (error: unknown, title: string = t.states.didNotWork, retry?: () => unknown) => {
      const reason = !navigator.onLine
        ? t.states.offline
        : error instanceof Error
          ? error.message
          : '';
      const failure = { message: [title, reason].filter(Boolean).join('. '), retry };
      done(failure);
    },
    [done, t],
  );
}
