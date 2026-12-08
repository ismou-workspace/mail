import type { MailCheckStatus, MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import {
  Badge,
  Button,
  Caption,
  Code,
  DescriptionItem,
  DescriptionList,
  Inline,
  Stack,
  Text,
  useCopy,
} from '@ismou-workspace/ui';
import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { useMessages } from '../../translations';
import { relativeName } from './dns-zone';

export const recordVariant: Record<MailCheckStatus, 'success' | 'warning' | 'danger' | 'subtle'> = {
  ok: 'success',
  warning: 'warning',
  error: 'danger',
  skipped: 'subtle',
};

/** Copies a value, saying so for a moment. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const { copied, copy } = useCopy();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={() => void copy(value)}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

export interface DnsRecordProps {
  record: MailDnsRecord;
  /** The zone it goes in: its name shows relative to it unless `fullNames`. */
  zone: string;
  fullNames: boolean;
}

/** One record to publish: what it does, where it stands, and its name and value to copy. */
export function DnsRecord({ record, zone, fullNames }: DnsRecordProps) {
  const t = useMessages().domains;
  const name = fullNames ? record.name : relativeName(record.name, zone);
  return (
    <Stack gap="sm">
      <Inline gap="sm" justify="between" wrap>
        <Stack gap="xs">
          <Text strong>{t.kinds[record.kind]}</Text>
          <Caption>{t.kindHints[record.kind]}</Caption>
        </Stack>
        <Badge variant={recordVariant[record.status]}>{t.recordStatuses[record.status]}</Badge>
      </Inline>
      <DescriptionList>
        <DescriptionItem label={t.recordName}>
          <Inline gap="sm">
            <Badge variant="tag">{record.type}</Badge>
            <Code identifier>{name}</Code>
            <CopyButton value={name} label={t.copy(t.recordName)} />
          </Inline>
        </DescriptionItem>
        {record.priority !== null && (
          <DescriptionItem label={t.recordPriority}>{record.priority}</DescriptionItem>
        )}
        {record.value && (
          <DescriptionItem label={t.recordValue}>
            <Inline gap="sm">
              <Code identifier>{record.value}</Code>
              <CopyButton value={record.value} label={t.copy(t.recordValue)} />
            </Inline>
          </DescriptionItem>
        )}
      </DescriptionList>
      {record.message && record.status !== 'ok' && <Text muted>{record.message}</Text>}
      {record.found.length > 0 && record.status === 'error' && (
        <Caption>{t.found(record.found.join(' | '))}</Caption>
      )}
    </Stack>
  );
}
