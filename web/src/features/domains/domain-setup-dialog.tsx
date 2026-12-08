import type { MailDomain } from '@ismou-workspace/mail-contracts/api';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Caption,
  Checklist,
  ChecklistItem,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ErrorAlert,
  FormField,
  Inline,
  Progress,
  SectionLabel,
  SegmentedControl,
  Spinner,
  Stack,
  Text,
  useCopy,
} from '@ismou-workspace/ui';
import {
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  DotsThreeIcon,
  InfoIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MAIL_WEB_PATHS } from '../../app.paths';
import { useMessages } from '../../translations';
import { useMailDates } from '../messages/use-mail-dates';
import { AddressDialog } from '../settings/mailbox-dialogs';
import { DnsRecordsTable } from './dns-record';
import { isServerRecord, zoneFile } from './dns-zone';
import {
  useCheckDomain,
  useDeleteDomain,
  useRotateDomainKey,
  useUpdateDomain,
} from './use-domains';

/** How often an open setup checks a domain still being set up. */
const WATCH_INTERVAL_MS = 30_000;

/** The mail app, providing mailboxes on the platform's domains. */
const MAIL_PROVIDER_ID = 'mail';

export interface DomainSetupDialogProps {
  domain: MailDomain;
  /** Its owner, or an administrator for one of the platform's: addresses may be made on it. */
  canCreateAddress: boolean;
  /** An administrator: the platform's domain's address policy, and the server's details. */
  administrator: boolean;
  onClose: () => void;
}

/**
 * Setting a domain up, laid out like a DNS host's records page: the records to publish in a
 * table (short or full names, or all at once as a zone file), the DNS host's page when its name
 * servers tell it, checks running by themselves while it waits, then its first address.
 */
export function DomainSetupDialog({
  domain,
  canCreateAddress,
  administrator,
  onClose,
}: DomainSetupDialogProps) {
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
  // The server's name is a local one: its MX has nothing to name, and nothing checks.
  const unnamed = domain.records.some((record) => record.kind === 'mx' && !record.value);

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
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{domain.name}</DialogTitle>
          <DialogDescription>
            {domain.checkedAt ? t.checkedAt(dates.full(domain.checkedAt)) : t.neverChecked}
          </DialogDescription>
        </DialogHeader>
        <Stack gap="lg">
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
          {unnamed && (
            <Alert variant="warning">
              <WarningIcon />
              <AlertTitle>{t.unnamed}</AlertTitle>
              <AlertDescription>
                <Stack gap="sm">
                  <Text>{administrator ? t.unnamedAdminHint : t.unnamedHint}</Text>
                  {administrator && (
                    <Button variant="outline" size="sm" className="self-start" asChild>
                      <Link to={MAIL_WEB_PATHS.administration}>{t.openServer}</Link>
                    </Button>
                  )}
                </Stack>
              </AlertDescription>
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
            <Stack gap="xs">
              <SectionLabel>{publishTitle}</SectionLabel>
              <Text muted>{t.publishHint}</Text>
            </Stack>
            <Inline gap="md" justify="between" wrap>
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
              <Inline gap="sm" wrap>
                {domain.dnsHost?.url && (
                  <Button variant="outline" asChild>
                    <a href={domain.dnsHost.url} target="_blank" rel="noreferrer">
                      <ArrowSquareOutIcon />
                      {t.openHost(domain.dnsHost.name)}
                    </a>
                  </Button>
                )}
                <Button variant="outline" onClick={() => void zone.copy(zoneFile(domain, owned))}>
                  {zone.copied ? <CheckIcon /> : <CopyIcon />}
                  {t.copyZone}
                </Button>
              </Inline>
            </Inline>
            <DnsRecordsTable records={required} zone={domain.zone} fullNames={fullNames} />
            <Alert variant="info">
              <InfoIcon />
              <AlertTitle>{t.txtTitle}</AlertTitle>
              <AlertDescription>{t.txtHint}</AlertDescription>
            </Alert>
            <Caption>{t.zoneHint}</Caption>
            <Caption>{t.proof}</Caption>
          </Stack>

          {optional.length > 0 && (
            <Stack gap="md">
              <Inline gap="sm" justify="between" wrap>
                <SectionLabel>{t.optional}</SectionLabel>
                <Button variant="ghost" size="sm" onClick={() => setShowOptional(!showOptional)}>
                  {showOptional ? t.hideOptional : t.showOptional}
                </Button>
              </Inline>
              {showOptional && (
                <DnsRecordsTable records={optional} zone={domain.zone} fullNames={fullNames} />
              )}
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
        </Stack>
        <DialogFooter>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t.more} title={t.more}>
                <DotsThreeIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {domain.status === 'verified' && (
                <DropdownMenuItem onSelect={() => rotate.mutate(domain.id)}>
                  {t.rotate}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                disabled={domain.mailboxes > 0 || remove.isPending}
                onSelect={() => remove.mutate(domain.id, { onSuccess: onClose })}
              >
                <Stack gap="xs">
                  <Text>{t.delete}</Text>
                  {domain.mailboxes > 0 && <Caption>{t.deleteBlocked}</Caption>}
                </Stack>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Inline gap="sm" justify="end" className="sm:flex-1">
            <Button variant="outline" onClick={onClose}>
              {t.close}
            </Button>
            <Button loading={checking || rotate.isPending} onClick={() => checkNow(domain.id)}>
              {t.check}
            </Button>
          </Inline>
        </DialogFooter>
      </DialogContent>
      {addressing && (
        <AddressDialog
          providerId={MAIL_PROVIDER_ID}
          domains={[{ id: domain.id, name: domain.name }]}
          open
          onOpenChange={setAddressing}
        />
      )}
    </Dialog>
  );
}
