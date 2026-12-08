import type { MailDomain } from '@ismou-workspace/mail-contracts/api';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Caption,
  Checklist,
  ChecklistItem,
  ErrorAlert,
  FormField,
  Inline,
  Progress,
  SectionLabel,
  SegmentedControl,
  Separator,
  Sheet,
  SheetBody,
  SheetContent,
  SheetFooter,
  SheetHeader,
  Spinner,
  Stack,
  Text,
  TextLink,
  useCopy,
} from '@ismou-workspace/ui';
import { CheckCircleIcon, CheckIcon, CopyIcon, WarningIcon } from '@phosphor-icons/react';
import { Fragment, useEffect, useState } from 'react';
import { useMessages } from '../../translations';
import { useMailDates } from '../messages/use-mail-dates';
import { AddressDialog } from '../settings/mailbox-dialogs';
import { DnsRecord } from './dns-record';
import { isServerRecord, zoneFile } from './dns-zone';
import {
  useCheckDomain,
  useDeleteDomain,
  useRotateDomainKey,
  useUpdateDomain,
} from './use-domains';

/** How often an open sheet checks a domain still being set up. */
const WATCH_INTERVAL_MS = 30_000;

/** The mail app, providing mailboxes on the platform's domains. */
const MAIL_PROVIDER_ID = 'mail';

export interface DomainSetupSheetProps {
  domain: MailDomain;
  /** Its owner, or an administrator for one of the platform's: addresses may be made on it. */
  canCreateAddress: boolean;
  /** An administrator: the platform's domain's address policy, and the server's details. */
  administrator: boolean;
  onClose: () => void;
}

/**
 * Setting a domain up, from the records to publish to its first address: each record to copy
 * (short or full names, or all at once as a zone file), the DNS host's page when its name
 * servers tell it, and checks running by themselves while it waits.
 */
export function DomainSetupSheet({
  domain,
  canCreateAddress,
  administrator,
  onClose,
}: DomainSetupSheetProps) {
  const t = useMessages().domains;
  const dates = useMailDates();
  const check = useCheckDomain();
  const rotate = useRotateDomainKey();
  const update = useUpdateDomain();
  const remove = useDeleteDomain();
  const zone = useCopy();
  const [fullNames, setFullNames] = useState(false);
  const [showOptional, setShowOptional] = useState(false);
  const [addressing, setAddressing] = useState(false);

  const owned = domain.records.filter((record) => !isServerRecord(record));
  const required = owned.filter((record) => record.required);
  const optional = owned.filter((record) => !record.required);
  const serverRecords = domain.records.filter(isServerRecord);
  const serverReady = serverRecords.every((record) => record.status !== 'error');
  const found = required.filter((record) => record.status === 'ok' || record.status === 'warning');
  const settingUp = domain.status !== 'verified';

  // While it waits for its records, it is checked now and then by itself.
  const { mutate: checkNow, isPending: checking } = check;
  useEffect(() => {
    if (!settingUp) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') checkNow(domain.id);
    }, WATCH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [settingUp, domain.id, checkNow]);

  const publishTitle = domain.dnsHost ? t.publishAt(domain.dnsHost.name) : t.publish;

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
          {domain.status === 'verified' && (
            <Alert variant="success">
              <CheckCircleIcon />
              <AlertTitle>{t.ready}</AlertTitle>
              <AlertDescription>
                <Stack gap="sm">
                  <Text>{t.readyHint}</Text>
                  {canCreateAddress && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="self-start"
                      onClick={() => setAddressing(true)}
                    >
                      {t.createAddress}
                    </Button>
                  )}
                </Stack>
              </AlertDescription>
            </Alert>
          )}
          {domain.status === 'degraded' && (
            <Alert variant="warning">
              <WarningIcon />
              <AlertTitle>{t.degraded}</AlertTitle>
              <AlertDescription>{t.degradedHint}</AlertDescription>
            </Alert>
          )}
          {settingUp && (
            <Stack gap="sm">
              <Inline gap="sm" justify="between">
                <Text strong>{t.progress(found.length, required.length)}</Text>
                {checking && <Spinner />}
              </Inline>
              <Progress
                value={required.length > 0 ? (found.length / required.length) * 100 : null}
                aria-label={t.progress(found.length, required.length)}
              />
              <Caption>{t.watching}</Caption>
            </Stack>
          )}

          <Stack gap="md">
            <Inline gap="sm" justify="between" wrap>
              <SectionLabel>{publishTitle}</SectionLabel>
              {domain.dnsHost?.url && (
                <TextLink href={domain.dnsHost.url} external>
                  {t.openHost(domain.dnsHost.name)}
                </TextLink>
              )}
            </Inline>
            <Text muted>{t.publishHint}</Text>
            <FormField label={t.names} htmlFor="domain-names" hint={t.namesHint(domain.zone)}>
              <SegmentedControl
                id="domain-names"
                label={t.names}
                value={fullNames ? 'full' : 'short'}
                onValueChange={(value) => setFullNames(value === 'full')}
                options={[
                  { value: 'short', label: t.shortNames },
                  { value: 'full', label: t.fullNames },
                ]}
              />
            </FormField>
            {required.map((record, index) => (
              <Fragment key={`${record.kind}-${record.name}`}>
                {index > 0 && <Separator />}
                <DnsRecord record={record} zone={domain.zone} fullNames={fullNames} />
              </Fragment>
            ))}
            <Stack gap="xs">
              <Button
                variant="outline"
                className="self-start"
                onClick={() => void zone.copy(zoneFile(domain, owned))}
              >
                {zone.copied ? <CheckIcon /> : <CopyIcon />}
                {t.copyZone}
              </Button>
              <Caption>{t.zoneHint}</Caption>
            </Stack>
          </Stack>

          {optional.length > 0 && (
            <Stack gap="md">
              <SectionLabel>{t.optional}</SectionLabel>
              {showOptional &&
                optional.map((record, index) => (
                  <Fragment key={`${record.kind}-${record.name}`}>
                    {index > 0 && <Separator />}
                    <DnsRecord record={record} zone={domain.zone} fullNames={fullNames} />
                  </Fragment>
                ))}
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => setShowOptional(!showOptional)}
              >
                {showOptional ? t.hideOptional : t.showOptional}
              </Button>
            </Stack>
          )}

          <Stack gap="md">
            <SectionLabel>{t.server}</SectionLabel>
            {serverReady ? (
              <Checklist>
                <ChecklistItem title={t.serverReady} description={t.serverReadyHint} />
              </Checklist>
            ) : (
              <Alert variant="warning">
                <WarningIcon />
                <AlertTitle>{t.serverNotReady}</AlertTitle>
                <AlertDescription>
                  {administrator
                    ? serverRecords
                        .filter((record) => record.status === 'error')
                        .map((record) => record.message)
                        .join(' ')
                    : t.serverNotReadyHint}
                </AlertDescription>
              </Alert>
            )}
          </Stack>

          {administrator && domain.ownerId === null && (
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
          )}
          <ErrorAlert title={t.updateFailed} error={update.error} />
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
          {domain.status === 'verified' && (
            <Button
              variant="outline"
              loading={rotate.isPending}
              onClick={() => rotate.mutate(domain.id)}
            >
              {t.rotate}
            </Button>
          )}
          <Button loading={checking} onClick={() => checkNow(domain.id)}>
            {t.check}
          </Button>
        </SheetFooter>
      </SheetContent>
      {addressing && (
        <AddressDialog
          providerId={MAIL_PROVIDER_ID}
          domains={[{ id: domain.id, name: domain.name }]}
          open
          onOpenChange={setAddressing}
        />
      )}
    </Sheet>
  );
}
