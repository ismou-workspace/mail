import type { MailCheckStatus, MailDnsRecord } from '@ismou-workspace/mail-contracts/api';
import {
  Badge,
  Button,
  Caption,
  Code,
  Inline,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  useCopy,
} from '@ismou-workspace/ui';
import { CheckIcon, CopyIcon } from '@phosphor-icons/react';
import { Fragment } from 'react';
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

/** A value to copy in a cell: the text wraps, its button stays beside it. */
function Copyable({ value, label }: { value: string; label: string }) {
  return (
    <Inline gap="xs">
      <Code identifier className="min-w-0 flex-1 text-foreground">
        {value}
      </Code>
      <CopyButton value={value} label={label} />
    </Inline>
  );
}

export interface DnsRecordsTableProps {
  records: readonly MailDnsRecord[];
  /** The zone they go in: names show relative to it unless `fullNames`. */
  zone: string;
  fullNames: boolean;
}

/**
 * The records to publish, as DNS hosts list them: type, name, value and priority to copy, what
 * each is for, whether it is found; under a record that fails, why.
 */
export function DnsRecordsTable({ records, zone, fullNames }: DnsRecordsTableProps) {
  const t = useMessages().domains;
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-20">{t.recordType}</TableHead>
          <TableHead className="w-1/4">{t.recordName}</TableHead>
          <TableHead>{t.recordValue}</TableHead>
          <TableHead className="w-20">{t.recordPriority}</TableHead>
          <TableHead className="w-40">{t.recordPurpose}</TableHead>
          <TableHead className="w-36">{t.recordStatus}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {records.map((record) => {
          const name = fullNames ? record.name : relativeName(record.name, zone);
          const failing = record.status === 'error' || record.status === 'warning';
          return (
            <Fragment key={`${record.kind}-${record.name}`}>
              <TableRow className={failing && record.message ? 'border-b-0' : undefined}>
                <TableCell className="align-top">
                  <Badge variant="tag">{record.type}</Badge>
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  <Copyable value={name} label={t.copy(t.recordName)} />
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  {record.value ? (
                    <Copyable value={record.value} label={t.copy(t.recordValue)} />
                  ) : (
                    <Text muted>—</Text>
                  )}
                </TableCell>
                <TableCell className="align-top">
                  {record.priority === null ? (
                    <Text muted>—</Text>
                  ) : (
                    <Copyable value={String(record.priority)} label={t.copy(t.recordPriority)} />
                  )}
                </TableCell>
                <TableCell className="whitespace-normal align-top">
                  <Stack gap="xs">
                    <Text strong>{t.kinds[record.kind]}</Text>
                    <Caption>{t.kindHints[record.kind]}</Caption>
                  </Stack>
                </TableCell>
                <TableCell className="align-top">
                  <Badge variant={recordVariant[record.status]}>
                    {t.recordStatuses[record.status]}
                  </Badge>
                </TableCell>
              </TableRow>
              {failing && record.message && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="whitespace-normal pt-0">
                    <Stack gap="xs">
                      <Text muted>{record.message}</Text>
                      {record.found.length > 0 && record.status === 'error' && (
                        <Caption>{t.found(record.found.join(' | '))}</Caption>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
