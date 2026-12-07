import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelQueueItem,
  checkDomain,
  checkServer,
  createDomain,
  createHostedMailbox,
  deleteDomain,
  deleteHostedMailbox,
  fetchDomains,
  fetchHostedMailboxes,
  fetchQueue,
  fetchServer,
  retryQueueItem,
  rotateDomainKey,
  saveServer,
  updateDomain,
  updateHostedMailbox,
} from '../../api/mail.api';

const keys = {
  server: ['mail', 'admin', 'server'] as const,
  domains: ['mail', 'admin', 'domains'] as const,
  hosted: ['mail', 'admin', 'hosted'] as const,
  queue: ['mail', 'admin', 'queue'] as const,
};

/** Every query of the administration, fresh again after a change (counts link them). */
function useAdminChange<Input, Output>(run: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['mail', 'admin'] }),
        queryClient.invalidateQueries({ queryKey: ['mail', 'capabilities'] }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
      ]),
  });
}

export const useServer = () =>
  useQuery({ queryKey: keys.server, queryFn: ({ signal }) => fetchServer(signal) });
export const useSaveServer = () => useAdminChange(saveServer);
export const useCheckServer = () => useMutation({ mutationFn: checkServer });

export const useDomains = () =>
  useQuery({ queryKey: keys.domains, queryFn: ({ signal }) => fetchDomains(signal) });
export const useCreateDomain = () => useAdminChange(createDomain);
export const useUpdateDomain = () =>
  useAdminChange(({ id, ...input }: Parameters<typeof updateDomain>[1] & { id: string }) =>
    updateDomain(id, input),
  );
export const useDeleteDomain = () => useAdminChange(deleteDomain);
export const useCheckDomain = () => useAdminChange(checkDomain);
export const useRotateDomainKey = () => useAdminChange(rotateDomainKey);

export const useHostedMailboxes = () =>
  useQuery({ queryKey: keys.hosted, queryFn: ({ signal }) => fetchHostedMailboxes(signal) });
export const useCreateHostedMailbox = () => useAdminChange(createHostedMailbox);
export const useUpdateHostedMailbox = () =>
  useAdminChange(({ id, ...input }: Parameters<typeof updateHostedMailbox>[1] & { id: string }) =>
    updateHostedMailbox(id, input),
  );
export const useDeleteHostedMailbox = () => useAdminChange(deleteHostedMailbox);

/** What waits to be delivered: refreshed now and then while it is shown. */
export const useQueue = () =>
  useQuery({
    queryKey: keys.queue,
    queryFn: ({ signal }) => fetchQueue(signal),
    refetchInterval: 30_000,
  });
export const useRetryQueueItem = () => useAdminChange(retryQueueItem);
export const useCancelQueueItem = () => useAdminChange(cancelQueueItem);
