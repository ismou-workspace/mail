import { AppAccountMenu, AssistantDock, useLauncherApps } from '@ismou-workspace/app-react';
import { AppFrame, AppIcon } from '@ismou-workspace/ui';
import { Link, Outlet } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { ComposerProvider } from '../composer/composer-provider';
import { MailSearchPalette } from '../search/mail-search-palette';
import { MailNavigation } from './mail-navigation';

export function MailLayout() {
  const t = useMessages();
  const apps = useLauncherApps();

  return (
    <ComposerProvider>
      <AppFrame
        appIcon={<AppIcon brand="mail" />}
        appName={t.layout.appName}
        apps={apps}
        brandLink={<Link to={MAIL_WEB_PATHS.home} />}
        navigation={<MailNavigation />}
        search={<MailSearchPalette />}
        account={<AppAccountMenu />}
        assistant={<AssistantDock />}
        layout="panels"
      >
        <Outlet />
      </AppFrame>
    </ComposerProvider>
  );
}
