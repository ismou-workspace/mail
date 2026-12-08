import { relayed, useDirectoryAccounts } from '@ismou-workspace/app-react';
import {
  CORE_API_PATHS,
  DirectoryAccountListSchema,
  formatDirectoryQuery,
} from '@ismou-workspace/contracts';
import type { MailHostedMailbox } from '@ismou-workspace/mail-contracts/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  EntityMenu,
  type EntityMenuAction,
  EntityMenuButton,
  ErrorAlert,
  FormField,
  FormGrid,
  Identity,
  Input,
  RowAction,
  RowColumns,
  RowList,
  RowListItem,
  RowListSkeleton,
  RowMeta,
  RowTarget,
  SearchBox,
  SelectButton,
  SelectOptions,
  SelectValue,
  SettingsSection,
  Stack,
  Text,
  Textarea,
} from '@ismou-workspace/ui';
import { fetchJson } from '@ismou-workspace/web-kit';
import { PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { useMessages } from '../../translations';
import { useDomains } from '../domains/use-domains';
import { useFileSize } from '../messages/use-mail-dates';
import {
  useCreateHostedMailbox,
  useDeleteHostedMailbox,
  useHostedMailboxes,
  useUpdateHostedMailbox,
} from './use-administration';

const MB = 1024 * 1024;
const SEARCH_DEBOUNCE_MS = 250;

/** Accounts of the platform matching a name or an email, once typing settles. */
function useAccountSearch(search: string) {
  const [settled] = useDebounce(search.trim(), SEARCH_DEBOUNCE_MS);
  return useQuery({
    queryKey: ['directory', { search: settled }],
    queryFn: ({ signal }) =>
      fetchJson(
        `${relayed(CORE_API_PATHS.directory)}?${formatDirectoryQuery({ search: settled })}`,
        DirectoryAccountListSchema,
        { signal },
      ),
    enabled: settled.length > 0,
  });
}

function NewMailboxDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useMessages().administration.hosted;
  const id = useId();
  const domains = (useDomains().data?.domains ?? []).filter(
    (domain) => domain.status !== 'pending',
  );
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState<{ id: string; name: string; email: string }>();
  const [local, setLocal] = useState('');
  const [domain, setDomain] = useState(domains[0]?.name ?? '');
  const [name, setName] = useState('');
  const [quota, setQuota] = useState('');
  const accounts = useAccountSearch(search);
  const create = useCreateHostedMailbox();
  const options = domains.map((item) => ({ value: item.name, label: `@${item.name}` }));
  const current = options.find((option) => option.value === domain) ?? options[0];

  function submit(event: FormEvent) {
    event.preventDefault();
    const domainName = domain || current?.value;
    if (!owner || !local.trim() || !domainName) return;
    create.mutate(
      {
        ownerId: owner.id,
        address: `${local.trim().toLowerCase()}@${domainName}`,
        name: name.trim() || null,
        quotaBytes: quota ? Number(quota) * MB : null,
      },
      { onSuccess: () => onOpenChange(false) },
    );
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
            {domains.length === 0 && <Text muted>{t.noDomain}</Text>}
            {owner ? (
              <Stack gap="sm">
                <Identity title={owner.name} description={owner.email} />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  onClick={() => setOwner(undefined)}
                >
                  {t.changeOwner}
                </Button>
              </Stack>
            ) : (
              <Stack gap="sm">
                <SearchBox
                  value={search}
                  onValueChange={setSearch}
                  placeholder={t.searchAccount}
                  label={t.owner}
                />
                {accounts.data && (
                  <RowList aria-label={t.owner}>
                    {accounts.data.accounts.slice(0, 6).map((account) => (
                      <RowListItem key={account.id}>
                        <RowTarget
                          type="button"
                          onClick={() =>
                            setOwner({ id: account.id, name: account.name, email: account.email })
                          }
                        >
                          <Identity title={account.name} description={account.email} />
                        </RowTarget>
                      </RowListItem>
                    ))}
                  </RowList>
                )}
              </Stack>
            )}
            <FormGrid>
              <FormField label={t.local} htmlFor={`${id}-local`}>
                <Input
                  id={`${id}-local`}
                  spellCheck={false}
                  value={local}
                  onChange={(event) => setLocal(event.target.value)}
                />
              </FormField>
              <FormField label={t.domain} htmlFor={`${id}-domain`}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <SelectButton
                      id={`${id}-domain`}
                      className="self-start"
                      disabled={options.length === 0}
                    >
                      {current && <SelectValue option={current} />}
                    </SelectButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <SelectOptions
                      value={current?.value ?? ''}
                      options={options}
                      onValueChange={setDomain}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </FormField>
              <FormField label={t.name} htmlFor={`${id}-name`}>
                <Input
                  id={`${id}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </FormField>
              <FormField label={t.quota} htmlFor={`${id}-quota`} hint={t.quotaHint}>
                <Input
                  id={`${id}-quota`}
                  type="number"
                  min={1}
                  suffix={t.megabytes}
                  value={quota}
                  onChange={(event) => setQuota(event.target.value)}
                />
              </FormField>
            </FormGrid>
            <ErrorAlert title={t.createFailed} error={create.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.cancel}
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!owner || !local.trim() || !current}
            >
              {t.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditMailboxDialog({
  mailbox,
  onClose,
}: {
  mailbox: MailHostedMailbox;
  onClose: () => void;
}) {
  const t = useMessages().administration.hosted;
  const id = useId();
  const [aliases, setAliases] = useState(mailbox.aliases.join('\n'));
  const [quota, setQuota] = useState(
    mailbox.quotaBytes ? String(Math.round(mailbox.quotaBytes / MB)) : '',
  );
  const update = useUpdateHostedMailbox();

  function submit(event: FormEvent) {
    event.preventDefault();
    update.mutate(
      {
        id: mailbox.id,
        aliases: aliases
          .split(/[\s,;]+/)
          .map((alias) => alias.trim().toLowerCase())
          .filter(Boolean),
        quotaBytes: quota ? Number(quota) * MB : null,
      },
      { onSuccess: onClose },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t.editTitle}</DialogTitle>
            <DialogDescription>{mailbox.address}</DialogDescription>
          </DialogHeader>
          <Stack gap="md">
            <FormField label={t.aliases} htmlFor={`${id}-aliases`} hint={t.aliasesHint}>
              <Textarea
                id={`${id}-aliases`}
                rows={4}
                spellCheck={false}
                value={aliases}
                onChange={(event) => setAliases(event.target.value)}
              />
            </FormField>
            <FormField label={t.quota} htmlFor={`${id}-quota`} hint={t.quotaHint}>
              <Input
                id={`${id}-quota`}
                type="number"
                min={1}
                suffix={t.megabytes}
                value={quota}
                onChange={(event) => setQuota(event.target.value)}
              />
            </FormField>
            <ErrorAlert title={t.updateFailed} error={update.error} />
          </Stack>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.cancel}
            </Button>
            <Button type="submit" loading={update.isPending}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteMailboxDialog({
  mailbox,
  onClose,
}: {
  mailbox: MailHostedMailbox;
  onClose: () => void;
}) {
  const t = useMessages().administration.hosted;
  const remove = useDeleteHostedMailbox();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.deleteTitle(mailbox.address)}</DialogTitle>
          <DialogDescription>{t.deleteDescription}</DialogDescription>
        </DialogHeader>
        <ErrorAlert title={t.deleteFailed} error={remove.error} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => remove.mutate(mailbox.id, { onSuccess: onClose })}
          >
            {t.delete}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Opened = { kind: 'new' } | { kind: 'edit' | 'delete'; mailbox: MailHostedMailbox };

/** The mailboxes the server hosts on its domains, each given to an account of the platform. */
export function HostedMailboxesSection() {
  const t = useMessages().administration.hosted;
  const fileSize = useFileSize();
  const mailboxes = useHostedMailboxes();
  const owners = useDirectoryAccounts(
    mailboxes.data?.mailboxes.map((mailbox) => mailbox.ownerId) ?? [],
  );
  const [opened, setOpened] = useState<Opened>();

  const actionsFor = (mailbox: MailHostedMailbox): EntityMenuAction[] => [
    {
      id: 'edit',
      label: t.edit,
      icon: <PencilSimpleIcon />,
      onSelect: () => setOpened({ kind: 'edit', mailbox }),
    },
    {
      id: 'delete',
      label: t.delete,
      icon: <TrashIcon />,
      destructive: true,
      onSelect: () => setOpened({ kind: 'delete', mailbox }),
    },
  ];

  function renderBody() {
    if (mailboxes.isError) return <ErrorAlert title={t.loadFailed} error={mailboxes.error} />;
    if (!mailboxes.data) return <RowListSkeleton label={t.loading} rows={3} />;
    if (mailboxes.data.mailboxes.length === 0) return <Text muted>{t.none}</Text>;
    return (
      <RowList aria-label={t.title}>
        {mailboxes.data.mailboxes.map((mailbox) => {
          const owner = owners.get(mailbox.ownerId);
          const usage = mailbox.quotaBytes
            ? t.usageOf(fileSize(mailbox.usedBytes), fileSize(mailbox.quotaBytes))
            : fileSize(mailbox.usedBytes);
          return (
            <EntityMenu
              key={mailbox.id}
              label={t.actionsFor(mailbox.address)}
              actions={actionsFor(mailbox)}
            >
              <RowListItem>
                <RowColumns>
                  <Identity
                    title={mailbox.address}
                    description={owner ? `${owner.name} · ${owner.email}` : t.unknownOwner}
                  />
                  <RowMeta>{usage}</RowMeta>
                </RowColumns>
                <RowAction>
                  <EntityMenuButton aria-label={t.actionsFor(mailbox.address)} />
                </RowAction>
              </RowListItem>
            </EntityMenu>
          );
        })}
      </RowList>
    );
  }

  return (
    <SettingsSection title={t.title} description={t.description}>
      <Stack gap="md">
        {renderBody()}
        <Button variant="outline" className="self-start" onClick={() => setOpened({ kind: 'new' })}>
          <PlusIcon />
          {t.add}
        </Button>
      </Stack>
      {opened?.kind === 'new' && (
        <NewMailboxDialog open onOpenChange={(open) => !open && setOpened(undefined)} />
      )}
      {opened?.kind === 'edit' && (
        <EditMailboxDialog mailbox={opened.mailbox} onClose={() => setOpened(undefined)} />
      )}
      {opened?.kind === 'delete' && (
        <DeleteMailboxDialog mailbox={opened.mailbox} onClose={() => setOpened(undefined)} />
      )}
    </SettingsSection>
  );
}
