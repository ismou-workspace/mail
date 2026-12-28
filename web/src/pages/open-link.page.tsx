import { Button, Empty } from '@ismou-workspace/ui';
import { useSearchParams } from 'react-router';
import { hostOf } from '../features/reader/open-host';
import { useMessages } from '../translations';

/** Where the links of a doubtful sender lead: it asks before going on. */
export function OpenLinkPage() {
  const t = useMessages();
  const [params] = useSearchParams();
  const url = params.get('url') ?? '';
  const host = hostOf(url);
  if (!host) return <Empty title={t.frame.notFound} />;
  return (
    <Empty
      title={t.reader.openHost(host)}
      action={
        <>
          <Button onClick={() => window.close()}>{t.common.cancel}</Button>
          <Button variant="danger" onClick={() => window.location.replace(url)}>
            {t.reader.open}
          </Button>
        </>
      }
    >
      <span className="break-all">{url}</span>
    </Empty>
  );
}
