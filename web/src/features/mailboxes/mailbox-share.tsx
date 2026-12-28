import { EntityShareDialog, entityTarget } from '@ismou-workspace/app-react';
import { useMessages } from '../../translations';
import type { MailboxEntity } from './use-mailboxes';

export function MailboxShare({
  mailbox,
  onClose,
}: {
  mailbox: MailboxEntity;
  onClose: () => void;
}) {
  const t = useMessages();
  return (
    <EntityShareDialog
      open
      onClose={onClose}
      onLeft={onClose}
      title={t.folders.shareTitle(mailbox.data.address)}
      text={t.folders.shareText}
      targets={[entityTarget(mailbox)]}
    />
  );
}
