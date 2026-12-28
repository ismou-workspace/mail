import { Navigate, Outlet, type RouteObject, useParams } from 'react-router';
import { MAIL_WEB_PARAMS, MAIL_WEB_PATHS } from './app.paths';
import { ComposeProvider } from './features/compose/compose-provider';
import { FIXED_FOLDERS } from './features/places/places';
import { ComposePage } from './pages/compose.page';
import { ErrorPage, NotFoundPage } from './pages/error.page';
import { FoldersPage } from './pages/folders.page';
import { MailPage } from './pages/mail.page';
import { MailboxAccessPage } from './pages/mailbox-access.page';
import { OpenLinkPage } from './pages/open-link.page';

/** The composer stands above every page. */
function ComposeRoot() {
  return (
    <ComposeProvider>
      <Outlet />
    </ComposeProvider>
  );
}

/** A mailbox's own address: the Inbox narrowed to it. */
function MailboxRoute() {
  const { providerId = '', ownerId = '', mailboxId = '' } = useParams();
  const params = new URLSearchParams({
    [MAIL_WEB_PARAMS.mailbox]: JSON.stringify([providerId, ownerId, mailboxId]),
  });
  return <Navigate to={`${MAIL_WEB_PATHS.inbox}?${params}`} replace />;
}

export const appRoutes: RouteObject[] = [
  {
    ErrorBoundary: ErrorPage,
    Component: ComposeRoot,
    children: [
      { path: MAIL_WEB_PATHS.mailbox, Component: MailboxRoute },
      { path: MAIL_WEB_PATHS.openLink, Component: OpenLinkPage },
      { path: MAIL_WEB_PATHS.compose, Component: ComposePage },
      { path: MAIL_WEB_PATHS.folders, Component: FoldersPage },
      { path: MAIL_WEB_PATHS.access, Component: MailboxAccessPage },
      {
        Component: MailPage,
        children: [
          MAIL_WEB_PATHS.inbox,
          MAIL_WEB_PATHS.starred,
          MAIL_WEB_PATHS.sent,
          MAIL_WEB_PATHS.folder,
          MAIL_WEB_PATHS.search,
          MAIL_WEB_PATHS.email,
          ...FIXED_FOLDERS.map((id) => MAIL_WEB_PATHS[id]),
        ].map((path) => ({ path, element: null })),
      },
      { path: '*', Component: NotFoundPage },
    ],
  },
];
