import { useAppSession } from '@ismou-workspace/app-react';
import { PageHeader, Panel, Stack, TabNav, TabNavItem } from '@ismou-workspace/ui';
import type * as React from 'react';
import { Link, useMatch } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';

/** The settings' page: its header, its parts (the account's; the server's, for administrators). */
export function SettingsFrame({ children }: { children: React.ReactNode }) {
  const t = useMessages().settings;
  const { administrator } = useAppSession();
  const inAdministration = useMatch(MAIL_WEB_PATHS.administration) !== null;
  return (
    <Panel scroll className="flex-1">
      <Stack gap="xl" className="max-w-3xl px-(--frame-gutter) py-8">
        <Stack gap="md">
          <PageHeader title={t.title} description={t.description} />
          {administrator && (
            <TabNav label={t.parts}>
              <TabNavItem asChild active={!inAdministration}>
                <Link to={MAIL_WEB_PATHS.settings}>{t.account}</Link>
              </TabNavItem>
              <TabNavItem asChild active={inAdministration}>
                <Link to={MAIL_WEB_PATHS.administration}>{t.administration}</Link>
              </TabNavItem>
            </TabNav>
          )}
        </Stack>
        {children}
      </Stack>
    </Panel>
  );
}
