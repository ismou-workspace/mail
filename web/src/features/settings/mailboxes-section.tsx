import { entityKey, useAppSession } from '@ismou-workspace/app-react';
import type { MailLink } from '@ismou-workspace/mail-contracts/api';
import {
  Badge,
  Button,
  EntityMenu,
  type EntityMenuAction,
  EntityMenuButton,
  ErrorAlert,
  Identity,
  Inline,
  RowAction,
  RowColumns,
  RowList,
  RowListItem,
  RowListSkeleton,
  SettingsSection,
  Stack,
  Text,
} from '@ismou-workspace/ui';
import { LinkIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useMessages } from '../../translations';
import {
  type MailboxEntity,
  sortMailboxes,
  useMailboxAbility,
  useMailboxes,
} from '../mailboxes/use-mailboxes';
import { LinkDialog } from './link-dialog';
import { AddressDialog, MailboxDialog } from './mailbox-dialogs';
import { useDeleteLink, useLinks } from './use-links';
import { useCapabilities } from './use-preferences';

/** The app providing mailboxes on the platform's domains and over IMAP. */
const MAIL_PROVIDER_ID = 'mail';

type Opened =
  | { kind: 'edit'; mailbox: MailboxEntity }
  | { kind: 'link'; link?: MailLink }
  | { kind: 'address' };

/**
 * The account's mailboxes: its addresses on the platform's domains, those linked over IMAP,
 * those at Gmail and those shared with it; what each sends as, and new ones.
 */
export function MailboxesSection() {
  const t = useMessages().settings;
  const { account } = useAppSession();
  const mailboxes = useMailboxes();
  const can = useMailboxAbility(mailboxes.data?.providers);
  const capabilities = useCapabilities();
  const links = useLinks();
  const removeLink = useDeleteLink();
  const [opened, setOpened] = useState<Opened>();
  const close = (open: boolean) => !open && setOpened(undefined);

  const linkOf = (mailbox: MailboxEntity) =>
    mailbox.providerId === MAIL_PROVIDER_ID
      ? links.data?.links.find((link) => link.id === mailbox.id)
      : undefined;
  const domains = capabilities.data?.domains ?? [];

  function actionsFor(mailbox: MailboxEntity): EntityMenuAction[] {
    const actions: EntityMenuAction[] = [];
    if (can(mailbox, 'update')) {
      actions.push({
        id: 'edit',
        label: t.mailboxes.edit,
        icon: <PencilSimpleIcon />,
        onSelect: () => setOpened({ kind: 'edit', mailbox }),
      });
    }
    const link = linkOf(mailbox);
    if (link) {
      actions.push(
        {
          id: 'link',
          label: t.mailboxes.editLink,
          icon: <LinkIcon />,
          onSelect: () => setOpened({ kind: 'link', link }),
        },
        {
          id: 'unlink',
          label: t.mailboxes.unlink,
          icon: <TrashIcon />,
          destructive: true,
          onSelect: () => removeLink.mutate(link.id),
        },
      );
    }
    return actions;
  }

  function renderBody() {
    if (mailboxes.isError) {
      return <ErrorAlert title={t.mailboxes.loadFailed} error={mailboxes.error} />;
    }
    if (!mailboxes.data) return <RowListSkeleton label={t.mailboxes.loading} rows={2} />;
    const list = sortMailboxes(mailboxes.data.entities, account.id);
    if (list.length === 0) return <Text muted>{t.mailboxes.none}</Text>;
    return (
      <RowList aria-label={t.mailboxes.title}>
        {list.map((mailbox) => {
          const actions = actionsFor(mailbox);
          const link = linkOf(mailbox);
          const problem =
            link?.error ??
            (mailbox.data.status.state === 'error' ? mailbox.data.status.message : null);
          const row = (
            <RowListItem key={entityKey(mailbox)}>
              <RowColumns>
                <Identity
                  title={mailbox.data.address}
                  badge={
                    <Inline gap="xs">
                      <Badge variant="tag">{t.mailboxes.sources[mailbox.data.source]}</Badge>
                      {mailbox.ownerId !== account.id && (
                        <Badge variant="subtle">{t.mailboxes.shared}</Badge>
                      )}
                      {problem && <Badge variant="danger">{t.mailboxes.failing}</Badge>}
                    </Inline>
                  }
                  description={problem ?? mailbox.data.name ?? undefined}
                />
              </RowColumns>
              {actions.length > 0 && (
                <RowAction>
                  <EntityMenuButton aria-label={t.mailboxes.actionsFor(mailbox.data.address)} />
                </RowAction>
              )}
            </RowListItem>
          );
          return actions.length > 0 ? (
            <EntityMenu
              key={entityKey(mailbox)}
              label={t.mailboxes.actionsFor(mailbox.data.address)}
              actions={actions}
            >
              {row}
            </EntityMenu>
          ) : (
            row
          );
        })}
      </RowList>
    );
  }

  return (
    <SettingsSection title={t.mailboxes.title} description={t.mailboxes.description}>
      <Stack gap="md">
        {renderBody()}
        <ErrorAlert title={t.mailboxes.unlinkFailed} error={removeLink.error} />
        <Inline gap="sm" wrap>
          {domains.length > 0 && (
            <Button variant="outline" onClick={() => setOpened({ kind: 'address' })}>
              <PlusIcon />
              {t.mailboxes.newAddress}
            </Button>
          )}
          <Button variant="outline" onClick={() => setOpened({ kind: 'link' })}>
            <LinkIcon />
            {t.mailboxes.link}
          </Button>
        </Inline>
        <Text muted>{t.mailboxes.gmail}</Text>
      </Stack>
      {opened?.kind === 'edit' && (
        <MailboxDialog mailbox={opened.mailbox} open onOpenChange={close} />
      )}
      {opened?.kind === 'link' && <LinkDialog link={opened.link} open onOpenChange={close} />}
      {opened?.kind === 'address' && (
        <AddressDialog providerId={MAIL_PROVIDER_ID} domains={domains} open onOpenChange={close} />
      )}
    </SettingsSection>
  );
}
