import { MAIL_LIVE_TOPICS } from '@ismou-workspace/mail-contracts/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelQueueItem,
  checkServer,
  createHostedMailbox,
  deleteHostedMailbox,
  fetchHostedMailboxes,
  fetchQueue,
  fetchServer,
  retryQueueItem,
  saveServer,
  updateHostedMailbox,
} from '../../api/mail.api';
import { CAPABILITIES_KEY } from '../settings/use-preferences';

/** The administration's topic: every query of it. */
export const ADMINISTRATION_KEY = [MAIL_LIVE_TOPICS.administration] as const;

export const administrationKeys = {
  server: [...ADMINISTRATION_KEY, 'server'] as const,
  hosted: [...ADMINISTRATION_KEY, 'hosted'] as const,
  queue: [...ADMINISTRATION_KEY, 'queue'] as const,
};

/** Every query of the administration, fresh again after a change (counts link them). */
function useAdminChange<Input, Output>(run: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ADMINISTRATION_KEY }),
        queryClient.invalidateQueries({ queryKey: CAPABILITIES_KEY }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
      ]),
  });
}

export const useServer = () =>
  useQuery({ queryKey: administrationKeys.server, queryFn: ({ signal }) => fetchServer(signal) });
export const useSaveServer = () => useAdminChange(saveServer);
export const useCheckServer = () => useMutation({ mutationFn: checkServer });

export const useHostedMailboxes = () =>
  useQuery({
    queryKey: administrationKeys.hosted,
    queryFn: ({ signal }) => fetchHostedMailboxes(signal),
  });
export const useCreateHostedMailbox = () => useAdminChange(createHostedMailbox);
export const useUpdateHostedMailbox = () =>
  useAdminChange(({ id, ...input }: Parameters<typeof updateHostedMailbox>[1] & { id: string }) =>
    updateHostedMailbox(id, input),
  );
export const useDeleteHostedMailbox = () => useAdminChange(deleteHostedMailbox);

/** What waits to be delivered: refreshed now and then while it is shown. */
export const useQueue = () =>
  useQuery({
    queryKey: administrationKeys.queue,
    queryFn: ({ signal }) => fetchQueue(signal),
    refetchInterval: 30_000,
  });
export const useRetryQueueItem = () => useAdminChange(retryQueueItem);
export const useCancelQueueItem = () => useAdminChange(cancelQueueItem);
