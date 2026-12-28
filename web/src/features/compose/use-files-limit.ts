import { useQuery } from '@tanstack/react-query';
import { fetchLimits } from '../../api/mail.api';
import { filesLimit } from './compose';

/** What an email's files may weigh on this server. */
export function useFilesLimit(): number {
  const limits = useQuery({
    queryKey: ['mail', 'limits'],
    queryFn: ({ signal }) => fetchLimits(signal),
    staleTime: 5 * 60_000,
  });
  return filesLimit(limits.data?.maxEmailBytes);
}
