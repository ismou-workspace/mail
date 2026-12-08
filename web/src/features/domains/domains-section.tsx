import { useAppSession, useDirectoryAccounts } from '@ismou-workspace/app-react';
import type { MailDomain, MailDomainStatus } from '@ismou-workspace/mail-contracts/api';
import {
  Badge,
  Button,
  ErrorAlert,
  Identity,
  RowList,
  RowListItem,
  RowListSkeleton,
  RowMeta,
  RowTarget,
  SettingsSection,
  Stack,
  Text,
} from '@ismou-workspace/ui';
import { PlusIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useMessages } from '../../translations';
import { useCapabilities } from '../settings/use-preferences';
import { isServerRecord } from './dns-zone';
import { DomainSetupDialog } from './domain-setup-dialog';
import { NewDomainDialog } from './new-domain-dialog';
import { useDomains } from './use-domains';

export const domainVariant: Record<MailDomainStatus, 'warning' | 'success' | 'danger'> = {
  pending: 'warning',
  verified: 'success',
  degraded: 'danger',
};

/** How far its setup went: its required records found, of those to publish. */
function progressOf(domain: MailDomain) {
  const required = domain.records.filter((record) => record.required && !isServerRecord(record));
  const found = required.filter((record) => record.status === 'ok' || record.status === 'warning');
  return { found: found.length, total: required.length };
}

export interface DomainsSectionProps {
  /** `account`: the account's own domains; `administration`: every domain, the platform's added. */
  scope: 'account' | 'administration';
}

/**
 * Domains to receive and send for: an account's own (added, set up, then addresses made on
 * them), or every one for administrators.
 */
export function DomainsSection({ scope }: DomainsSectionProps) {
  const t = useMessages().domains;
  const { account, administrator } = useAppSession();
  const capabilities = useCapabilities();
  const domains = useDomains();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const administration = scope === 'administration';
  const list =
    domains.data?.domains.filter((domain) => administration || domain.ownerId === account.id) ?? [];
  const owners = useDirectoryAccounts(
    administration ? list.flatMap((domain) => (domain.ownerId ? [domain.ownerId] : [])) : [],
  );
  const open = list.find((domain) => domain.id === openId);
  const canAdd = administration ? administrator : (capabilities.data?.ownDomains ?? false);

  // An account that may not add any, and has none: nothing to show.
  if (!administration && !canAdd && list.length === 0) return null;

  const ownerOf = (domain: MailDomain) => {
    if (domain.ownerId === null) return `${t.platform} · ${t.policies[domain.addressPolicy]}`;
    const owner = owners.get(domain.ownerId);
    return owner ? t.ownedBy(owner.name) : t.unknownOwner;
  };

  const describe = (domain: MailDomain) => {
    if (domain.status !== 'pending') return administration ? ownerOf(domain) : undefined;
    const { found, total } = progressOf(domain);
    const progress = t.progress(found, total);
    return administration ? `${ownerOf(domain)} · ${progress}` : progress;
  };

  function renderBody() {
    if (domains.isError) return <ErrorAlert title={t.loadFailed} error={domains.error} />;
    if (!domains.data) return <RowListSkeleton label={t.loading} rows={2} />;
    if (list.length === 0) return <Text muted>{t.none}</Text>;
    return (
      <RowList aria-label={administration ? t.adminTitle : t.title}>
        {list.map((domain) => (
          <RowListItem key={domain.id}>
            <RowTarget onClick={() => setOpenId(domain.id)}>
              <Identity
                title={domain.name}
                badge={
                  <Badge variant={domainVariant[domain.status]}>{t.statuses[domain.status]}</Badge>
                }
                description={describe(domain)}
              />
              <RowMeta>{t.mailboxes(domain.mailboxes)}</RowMeta>
            </RowTarget>
          </RowListItem>
        ))}
      </RowList>
    );
  }

  return (
    <SettingsSection
      title={administration ? t.adminTitle : t.title}
      description={administration ? t.adminDescription : t.description}
    >
      <Stack gap="md">
        {renderBody()}
        {canAdd && (
          <Button variant="outline" className="self-start" onClick={() => setCreating(true)}>
            <PlusIcon />
            {t.add}
          </Button>
        )}
      </Stack>
      {creating && (
        <NewDomainDialog
          platform={administration}
          open
          onOpenChange={setCreating}
          onCreated={(domain) => {
            setCreating(false);
            setOpenId(domain.id);
          }}
        />
      )}
      {open && (
        <DomainSetupDialog
          domain={open}
          canCreateAddress={open.ownerId === account.id}
          administrator={administrator}
          onClose={() => setOpenId(undefined)}
        />
      )}
    </SettingsSection>
  );
}
