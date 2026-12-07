import type { RouteObject } from 'react-router';
import { MAIL_WEB_PATHS } from './app.paths';
import { MailLayout } from './features/layout/mail-layout';
import { AdministrationPage } from './pages/administration.page';
import { ErrorPage } from './pages/error.page';
import { MailPage } from './pages/mail.page';
import { MailboxPage } from './pages/mailbox.page';
import { MessagePage } from './pages/message.page';
import { SettingsPage } from './pages/settings.page';

export const appRoutes: RouteObject[] = [
  {
    Component: MailLayout,
    ErrorBoundary: ErrorPage,
    children: [
      {
        path: MAIL_WEB_PATHS.home,
        Component: MailPage,
        // The reader renders beside the list, so the list keeps its scroll and focus.
        children: [{ path: MAIL_WEB_PATHS.message, Component: MessagePage }],
      },
      { path: MAIL_WEB_PATHS.mailbox, Component: MailboxPage },
      { path: MAIL_WEB_PATHS.settings, Component: SettingsPage },
      { path: MAIL_WEB_PATHS.administration, Component: AdministrationPage },
    ],
  },
];
