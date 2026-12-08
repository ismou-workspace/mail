import { useAppSession } from '@ismou-workspace/app-react';
import { EmptyState, Stack } from '@ismou-workspace/ui';
import { LockIcon } from '@phosphor-icons/react';
import { HostedMailboxesSection } from '../features/administration/hosted-mailboxes-section';
import { QueueSection } from '../features/administration/queue-section';
import { ServerSection } from '../features/administration/server-section';
import { DomainsSection } from '../features/domains/domains-section';
import { SettingsFrame } from '../features/settings/settings-frame';
import { useMessages } from '../translations';

/** The mail server, its domains, the mailboxes it hosts and what it delivers: administrators. */
export function AdministrationPage() {
  const t = useMessages().administration;
  const { administrator } = useAppSession();
  return (
    <SettingsFrame>
      {administrator ? (
        <Stack gap="lg">
          <ServerSection />
          <DomainsSection scope="administration" />
          <HostedMailboxesSection />
          <QueueSection />
        </Stack>
      ) : (
        <EmptyState
          variant="plain"
          icon={<LockIcon />}
          title={t.restricted.title}
          description={t.restricted.description}
        />
      )}
    </SettingsFrame>
  );
}
