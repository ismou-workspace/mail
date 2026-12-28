import { useAppSession } from '@ismou-workspace/app-react';
import { coreSettingsUrl } from '@ismou-workspace/contracts';

/** A page of Mail's settings, which the core draws. */
export function useSettingsUrl() {
  const { coreUrl, appId } = useAppSession();
  return (page: 'main' | 'mailbox', of?: string) =>
    coreSettingsUrl(coreUrl, { place: 'apps', appId, page, ...(of && { of }) });
}
