import {
  Badge,
  Button,
  Caption,
  ErrorAlert,
  Inline,
  RowListSkeleton,
  SettingsSection,
  Stack,
  Text,
} from '@ismou-workspace/ui';
import { useMessages } from '../../translations';
import { useMailDates } from '../messages/use-mail-dates';
import { useCancelQueueItem, useQueue, useRetryQueueItem } from './use-administration';

const stateVariant = {
  pending: 'subtle',
  deferred: 'warning',
  delivered: 'success',
  failed: 'danger',
} as const;

/** What the server still tries to deliver, and why it couldn't yet. */
export function QueueSection() {
  const t = useMessages().administration.queue;
  const dates = useMailDates();
  const queue = useQueue();
  const retry = useRetryQueueItem();
  const cancel = useCancelQueueItem();

  function renderBody() {
    if (queue.isError) return <ErrorAlert title={t.loadFailed} error={queue.error} />;
    if (!queue.data) return <RowListSkeleton label={t.loading} rows={2} />;
    if (queue.data.items.length === 0) return <Text muted>{t.empty}</Text>;
    return queue.data.items.map((item) => (
      <Stack key={item.id} gap="sm">
        <Inline gap="sm" justify="between" wrap>
          <Stack gap="xs">
            <Text strong>{item.subject || t.noSubject}</Text>
            <Caption>
              {t.from(item.from)} · {t.attempts(item.attempts)}
              {item.nextAttemptAt ? ` · ${t.next(dates.full(item.nextAttemptAt))}` : ''}
            </Caption>
          </Stack>
          <Inline gap="sm">
            <Button
              variant="outline"
              size="sm"
              loading={retry.isPending && retry.variables === item.id}
              onClick={() => retry.mutate(item.id)}
            >
              {t.retry}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              loading={cancel.isPending && cancel.variables === item.id}
              onClick={() => cancel.mutate(item.id)}
            >
              {t.cancel}
            </Button>
          </Inline>
        </Inline>
        {item.recipients.map((recipient) => (
          <Inline key={recipient.address} gap="sm" wrap>
            <Badge variant={stateVariant[recipient.state]}>{t.states[recipient.state]}</Badge>
            <Text>{recipient.address}</Text>
            {recipient.lastError && <Caption>{recipient.lastError}</Caption>}
          </Inline>
        ))}
      </Stack>
    ));
  }

  return (
    <SettingsSection title={t.title} description={t.description}>
      <Stack gap="lg">
        {renderBody()}
        <ErrorAlert title={t.failed} error={retry.error ?? cancel.error} />
      </Stack>
    </SettingsSection>
  );
}
