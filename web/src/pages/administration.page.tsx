import { useAppSession } from '@ismou-workspace/app-react';
import { EmptyState, Stack } from '@ismou-workspace/ui';
import { LockIcon } from '@phosphor-icons/react';
import { HostedMailboxesSection } from '../features/administration/hosted-mailboxes-section';
import { QueueSection } from '../features/administration/queue-section';
import {
  AdvancedSection,
  PoliciesSection,
  SendingSection,
  ServerStatusSection,
} from '../features/administration/server-section';
import { DomainsSection } from '../features/domains/domains-section';
import { SettingsFrame } from '../features/settings/settings-frame';
import { useMessages } from '../translations';

/**
 * The mail server for administrators, from what everyone needs to what only some set up: its
 * status, the domains and mailboxes, how it sends, accounts' rights and limits, the delivery
 * queue, then filtering services.
 */
export function AdministrationPage() {
  const t = useMessages().administration;
  const { administrator } = useAppSession();
  return (
    <SettingsFrame>
      {administrator ? (
        <Stack gap="lg">
          {/* From what every administrator looks at to what only some set up. */}
          <ServerStatusSection />
          <DomainsSection scope="administration" />
          <HostedMailboxesSection />
          <SendingSection />
          <PoliciesSection />
          <QueueSection />
          <AdvancedSection />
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
