import { AppAccountMenu, AssistantDock, useLauncherApps } from '@ismou-workspace/app-react';
import { AppFrame, AppIcon, MainAction } from '@ismou-workspace/ui';
import { PencilSimpleIcon } from '@phosphor-icons/react';
import { Link, Outlet, useLocation, useNavigationType } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { emptyCompose } from '../composer/compose';
import { ComposerProvider, useComposer } from '../composer/composer-provider';
import { MailSelectionProvider } from '../emails/mail-selection';
import { useMailLocation } from '../emails/use-mail-location';
import { mailboxOfKey, useMailboxes } from '../mailboxes/use-mailboxes';
import { MailSearchPalette } from '../search/mail-search-palette';
import { MailNavigation, MailSettingsNavigation } from './mail-navigation';

/** Writing a new email, on every page: from the mailbox listed, once there is one. */
function ComposeAction() {
  const t = useMessages();
  const composer = useComposer();
  const location = useMailLocation();
  const mailboxes = useMailboxes();
  if ((mailboxes.data?.entities.length ?? 0) === 0) return null;
  const mailbox = mailboxOfKey(mailboxes.data?.entities, location.mailboxKey);
  return (
    <MainAction
      label={t.composer.newEmail}
      icon={<PencilSimpleIcon />}
      onClick={() => composer.compose(emptyCompose(mailbox))}
    />
  );
}

export function MailLayout() {
  const t = useMessages();
  const apps = useLauncherApps();
  // A page entered by a link comes from the right, one reached by the history's back from the left.
  const { pathname } = useLocation();
  const navigation = useNavigationType();

  return (
    <ComposerProvider>
      <MailSelectionProvider>
        <AppFrame
          appIcon={<AppIcon brand="mail" />}
          appName={t.layout.appName}
          apps={apps}
          brandLink={<Link to={MAIL_WEB_PATHS.home} />}
          action={<ComposeAction />}
          navigation={<MailNavigation />}
          sidebarFooter={<MailSettingsNavigation />}
          search={<MailSearchPalette />}
          account={<AppAccountMenu />}
          pageKey={pathname}
          pageDirection={navigation === 'POP' ? 'back' : 'forward'}
          layout="panels"
        >
          <Outlet />
        </AppFrame>
        <AssistantDock />
      </MailSelectionProvider>
    </ComposerProvider>
  );
}
