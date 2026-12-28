import { AppAccount, AppBar } from '@ismou-workspace/app-react';
import { AppPage, Button, Empty, PageHead } from '@ismou-workspace/ui';
import { useNavigate } from 'react-router';
import { MAIL_WEB_PATHS } from '../app.paths';
import { useMessages } from '../translations';

export function NotFoundPage() {
  const t = useMessages();
  const navigate = useNavigate();
  const home = () => void navigate(MAIL_WEB_PATHS.inbox);
  return (
    <AppPage
      head={<PageHead title={t.places.inbox} onBack={home} account={<AppAccount />} />}
      bar={<AppBar />}
    >
      <Empty
        title={t.frame.notFound}
        action={
          <Button variant="white" onClick={home}>
            {t.frame.home}
          </Button>
        }
      />
    </AppPage>
  );
}

/** A rendering that failed. */
export function ErrorPage() {
  const t = useMessages();
  return (
    <Empty
      title={t.frame.failedTitle}
      action={
        <Button variant="ink" onClick={() => window.location.reload()}>
          {t.common.retry}
        </Button>
      }
    />
  );
}
