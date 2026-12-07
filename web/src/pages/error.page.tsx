import { RouteErrorMessage } from '@ismou-workspace/ui';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { MAIL_WEB_PATHS } from '../app.paths';
import { useMessages } from '../translations';

const NOT_FOUND = 404;

/** Unknown routes and unexpected rendering errors. */
export function ErrorPage() {
  const t = useMessages();
  const error = useRouteError();

  return (
    <RouteErrorMessage
      notFound={isRouteErrorResponse(error) && error.status === NOT_FOUND}
      homeLink={<Link to={MAIL_WEB_PATHS.home}>{t.layout.backToMail}</Link>}
    />
  );
}
