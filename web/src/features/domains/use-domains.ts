import {
  MAIL_LIVE_TOPICS,
  type MailDomain,
  type MailDomainList,
} from '@ismou-workspace/mail-contracts/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  checkDomain,
  createDomain,
  deleteDomain,
  fetchDomains,
  rotateDomainKey,
  updateDomain,
} from '../../api/mail.api';
import { ADMINISTRATION_KEY } from '../administration/use-administration';
import { CAPABILITIES_KEY } from '../settings/use-preferences';

/** The domains' topic: their list, and what the account may do (`CAPABILITIES_KEY`). */
const DOMAINS_TOPIC_KEY = [MAIL_LIVE_TOPICS.domains] as const;
export const DOMAINS_KEY = [MAIL_LIVE_TOPICS.domains, 'list'] as const;

/** The account's own domains (administrators: every one). */
export const useDomains = () =>
  useQuery({ queryKey: DOMAINS_KEY, queryFn: ({ signal }) => fetchDomains(signal) });

/** After a domain changed: the domains, what the account may do, and the administration. */
function useDomainChange<Input, Output>(run: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: DOMAINS_TOPIC_KEY }),
        queryClient.invalidateQueries({ queryKey: ADMINISTRATION_KEY }),
      ]),
  });
}

export const useCreateDomain = () => useDomainChange(createDomain);
export const useUpdateDomain = () =>
  useDomainChange(({ id, ...input }: Parameters<typeof updateDomain>[1] & { id: string }) =>
    updateDomain(id, input),
  );
export const useDeleteDomain = () => useDomainChange(deleteDomain);
export const useRotateDomainKey = () => useDomainChange(rotateDomainKey);

/**
 * Its records checked now: the domain replaced in the list as it comes back, and what depends
 * on it fetched again only when its status changed (a page watching it checks often).
 */
export function useCheckDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: checkDomain,
    onSuccess: async (checked: MailDomain) => {
      const before = queryClient
        .getQueryData<MailDomainList>(DOMAINS_KEY)
        ?.domains.find((domain) => domain.id === checked.id);
      queryClient.setQueryData<MailDomainList>(DOMAINS_KEY, (list) =>
        list
          ? {
              domains: list.domains.map((domain) => (domain.id === checked.id ? checked : domain)),
            }
          : list,
      );
      if (before?.status !== checked.status) {
        await queryClient.invalidateQueries({ queryKey: CAPABILITIES_KEY });
      }
    },
    // A claim another account verified first is gone: the list says so.
    onError: () => queryClient.invalidateQueries({ queryKey: DOMAINS_KEY }),
  });
}
