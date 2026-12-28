import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MAIL_WEB_PATHS } from '../app.paths';
import { useComposer } from '../features/compose/compose-context';
import { composeOfSearch } from '../features/compose/mailto';
import { useMailboxes } from '../features/mailboxes/use-mailboxes';

/** An address that writes: `mailto:` links and words shared. Nothing is sent by it. */
export function ComposePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const composer = useComposer();
  const { isPending } = useMailboxes();
  const opened = useRef(false);
  useEffect(() => {
    if (isPending || opened.current) return;
    opened.current = true;
    composer.open({ kind: 'new', ...composeOfSearch(params) });
    navigate(MAIL_WEB_PATHS.inbox, { replace: true });
  }, [isPending, params, composer, navigate]);
  return null;
}
