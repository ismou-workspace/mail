import { Stack } from '@ismou-workspace/ui';
import { MailboxesSection } from '../features/settings/mailboxes-section';
import { PreferencesSection } from '../features/settings/preferences-section';
import { SettingsFrame } from '../features/settings/settings-frame';

/** The account's mailboxes and how it reads and sends. */
export function SettingsPage() {
  return (
    <SettingsFrame>
      <Stack gap="lg">
        <MailboxesSection />
        <PreferencesSection />
      </Stack>
    </SettingsFrame>
  );
}
