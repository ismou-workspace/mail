import type { MailDomain, MailDomainStatus } from '@ismou-workspace/mail-contracts/api';
import {
  Badge,
  Button,
  Caption,
  CopyableCodeBlock,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorAlert,
  FormField,
  Identity,
  Inline,
  Input,
  RowList,
  RowListItem,
  RowListSkeleton,
  RowMeta,
  RowTarget,
  SectionLabel,
  SegmentedControl,
  SettingsSection,
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  Stack,
  Text,
} from '@ismou-workspace/ui';
import { PlusIcon } from '@phosphor-icons/react';
import { type FormEvent, useId, useState } from 'react';
import { useMessages } from '../../translations';
import { useMailDates } from '../messages/use-mail-dates';
import {
  useCheckDomain,
  useCreateDomain,
  useDeleteDomain,
  useDomains,
  useRotateDomainKey,
  useUpdateDomain,
} from './use-administration';

const domainVariant: Record<MailDomainStatus, 'warning' | 'success' | 'danger'> = {
  pending: 'warning',
  verified: 'success',
  degraded: 'danger',
};
const recordVariant = {
  ok: 'success',
  warning: 'warning',
  error: 'danger',
  skipped: 'subtle',
} as const;

function NewDomainDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().administration.domains;
  const id = useId();
  const [name, setName] = useState('');
  const [policy, setPolicy] = useState<'administrators' | 'everyone'>('administrators');
  const create = useCreateDomain();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) {
      create.mutate(
        { name: name.trim(), addressPolicy: policy },
        { onSuccess: () => onOpenChange(false) },
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t.newTitle}</DialogTitle>
            <DialogDescription>{t.newDescription}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.name} htmlFor={`${id}-name`} hint={t.nameHint}>
              <Input
                id={`${id}-name`}
                autoFocus
                spellCheck={false}
                placeholder="example.org"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <FormField label={t.policy} htmlFor={`${id}-policy`} hint={t.policyHint}>
              <SegmentedControl
                id={`${id}-policy`}
                label={t.policy}
                value={policy}
                onValueChange={setPolicy}
                options={[
                  { value: 'administrators', label: t.policies.administrators },
                  { value: 'everyone', label: t.policies.everyone },
                ]}
              />
            </FormField>
            <ErrorAlert title={t.createFailed} error={create.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!name.trim()}>
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A domain: the records to publish and where each stands, its policy, its key. */
function DomainSheet({ domain, onClose }: { domain: MailDomain; onClose: () => void }) {
  const t = useMessages().administration.domains;
  const dates = useMailDates();
  const check = useCheckDomain();
  const rotate = useRotateDomainKey();
  const update = useUpdateDomain();
  const remove = useDeleteDomain();
  const required = domain.records.filter((record) => record.required);
  const advice = domain.records.filter((record) => !record.required);

  const renderRecord = (record: MailDomain['records'][number]) => (
    <Stack key={`${record.kind}-${record.name}-${record.value}`} gap="sm">
      <Inline gap="sm" wrap>
        <Badge variant={recordVariant[record.status]}>{t.statuses[record.status]}</Badge>
        <Text strong>{t.kinds[record.kind]}</Text>
        <Badge variant="tag">{record.type}</Badge>
        {record.priority !== null && <Caption>{t.priority(record.priority)}</Caption>}
      </Inline>
      <Caption>{t.recordName}</Caption>
      <CopyableCodeBlock value={record.name} />
      {record.value && (
        <>
          <Caption>{t.recordValue}</Caption>
          <CopyableCodeBlock value={record.value} />
        </>
      )}
      {record.message && <Text muted>{record.message}</Text>}
      {record.found.length > 0 && record.status !== 'ok' && (
        <Caption>{t.found(record.found.join(' | '))}</Caption>
      )}
    </Stack>
  );

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent size="lg">
        <SheetHeader
          title={domain.name}
          description={
            domain.checkedAt ? t.checkedAt(dates.full(domain.checkedAt)) : t.neverChecked
          }
        />
        <SheetBody>
          <Inline gap="sm">
            <Badge variant={domainVariant[domain.status]}>{t.domainStatuses[domain.status]}</Badge>
            <Caption>{t.statusHints[domain.status]}</Caption>
          </Inline>
          <FormField label={t.policy} htmlFor="domain-policy" hint={t.policyHint}>
            <SegmentedControl
              id="domain-policy"
              label={t.policy}
              value={domain.addressPolicy}
              onValueChange={(addressPolicy) => update.mutate({ id: domain.id, addressPolicy })}
              options={[
                { value: 'administrators', label: t.policies.administrators },
                { value: 'everyone', label: t.policies.everyone },
              ]}
            />
          </FormField>
          <ErrorAlert title={t.updateFailed} error={update.error} />
          <Stack gap="lg">
            <SectionLabel>{t.required}</SectionLabel>
            {required.map(renderRecord)}
          </Stack>
          {advice.length > 0 && (
            <Stack gap="lg">
              <SectionLabel>{t.advice}</SectionLabel>
              {advice.map(renderRecord)}
            </Stack>
          )}
          <ErrorAlert title={t.checkFailed} error={check.error ?? rotate.error} />
          <ErrorAlert title={t.deleteFailed} error={remove.error} />
        </SheetBody>
        <SheetFooter>
          <Button
            variant="danger"
            loading={remove.isPending}
            disabled={domain.mailboxes > 0}
            title={domain.mailboxes > 0 ? t.deleteBlocked : undefined}
            onClick={() => remove.mutate(domain.id, { onSuccess: onClose })}
          >
            {t.delete}
          </Button>
          <Button
            variant="outline"
            loading={rotate.isPending}
            onClick={() => rotate.mutate(domain.id)}
          >
            {t.rotate}
          </Button>
          <Button loading={check.isPending} onClick={() => check.mutate(domain.id)}>
            {t.check}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/**
 * The domains the server receives and sends for: added, then verified once every record mail
 * providers require is published.
 */
export function DomainsSection() {
  const t = useMessages().administration.domains;
  const domains = useDomains();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const open = domains.data?.domains.find((domain) => domain.id === openId);

  function renderBody() {
    if (domains.isError) return <ErrorAlert title={t.loadFailed} error={domains.error} />;
    if (!domains.data) return <RowListSkeleton label={t.loading} rows={2} />;
    if (domains.data.domains.length === 0) return <Text muted>{t.none}</Text>;
    return (
      <RowList aria-label={t.title}>
        {domains.data.domains.map((domain) => (
          <RowListItem key={domain.id}>
            <RowTarget onClick={() => setOpenId(domain.id)}>
              <Identity
                title={domain.name}
                badge={
                  <Badge variant={domainVariant[domain.status]}>
                    {t.domainStatuses[domain.status]}
                  </Badge>
                }
                description={t.policies[domain.addressPolicy]}
              />
              <RowMeta>{t.mailboxes(domain.mailboxes)}</RowMeta>
            </RowTarget>
          </RowListItem>
        ))}
      </RowList>
    );
  }

  return (
    <SettingsSection title={t.title} description={t.description}>
      <Stack gap="md">
        {renderBody()}
        <Button variant="outline" className="self-start" onClick={() => setCreating(true)}>
          <PlusIcon />
          {t.add}
        </Button>
      </Stack>
      {creating && <NewDomainDialog open onOpenChange={setCreating} />}
      {open && <DomainSheet domain={open} onClose={() => setOpenId(undefined)} />}
    </SettingsSection>
  );
}
