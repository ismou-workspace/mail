import { entityKey } from '@ismou-workspace/app-react';
import {
  AttachmentChips,
  DeliveryWord,
  Dot,
  List,
  Row,
  type RowSelection,
  Source,
} from '@ismou-workspace/ui';
import { ArrowBendUpLeftIcon, CloudIcon, StarIcon, UsersIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useMessages } from '../../translations';
import { displayName } from '../compose/recipients';
import { type ContactEntity, faceOf } from '../contacts/use-contacts-by-address';
import { downloadAll, filesOf, kindOfFile } from '../reader/attachment-files';
import { useMailDates } from './mail-dates';
import type { EmailEntity } from './use-emails';

export interface EmailRowProps {
  email: EmailEntity;
  /** Who it is written to is shown, rather than who it is from. */
  outgoing: boolean;
  /** The name of its mailbox when it is shared and every mailbox is listed. */
  shared?: string | undefined;
  /** The name of its source when it lives elsewhere. */
  source?: string | undefined;
  starHidden: boolean;
  compact: boolean;
  current: boolean;
  contacts: ReadonlyMap<string, ContactEntity>;
  selection?: RowSelection | undefined;
  onOpen: () => void;
  onOpenFile: (attachmentId: string) => void;
  /** Wraps the row's content: dragging, swiping, the menu of a right click. */
  wrap?: (children: ReactNode) => ReactNode;
}

export function useWho() {
  const t = useMessages();
  return (email: EmailEntity, outgoing: boolean): { name: string; address: string } => {
    if (!outgoing) {
      const { from } = email.data;
      return { name: displayName(from) || t.list.unknownSender, address: from?.address ?? '' };
    }
    const all = [...email.data.to, ...email.data.cc, ...email.data.bcc];
    if (all.length === 0) return { name: t.list.noRecipient, address: '' };
    return {
      name: t.list.toNames(all.map(displayName).join(', ')),
      address: all[0]?.address ?? '',
    };
  };
}

/** One email in a list. */
export function EmailRow({
  email,
  outgoing,
  shared,
  source,
  starHidden,
  compact,
  current,
  contacts,
  selection,
  onOpen,
  onOpenFile,
  wrap = (children) => children,
}: EmailRowProps) {
  const t = useMessages();
  const dates = useMailDates();
  const who = useWho()(email, outgoing);
  const { data } = email;
  const key = entityKey(email);
  const files = filesOf(email);
  const subject = data.subject || t.list.noSubject;
  const failed = data.sendError !== null;
  const delivery = data.delivery?.state;

  const date =
    data.sending?.state === 'held'
      ? t.list.sending
      : data.sending
        ? dates.moment(data.sending.at)
        : dates.short(data.date);

  const content = (
    <>
      <List>
        <Row
          media={{ person: { name: who.name, ...faceOf(contacts, who.address) } }}
          label={who.name}
          title={<span className={data.unread ? 'font-semibold' : 'font-normal'}>{who.name}</span>}
          detail={
            <>
              {data.draft && !data.sending && !failed && <b className="mr-1">{t.list.draft}</b>}
              {delivery === 'delayed' && <DeliveryWord state="late" />}
              {delivery === 'failed' && <DeliveryWord state="failed" />}
              {failed && <b className="mr-1 text-coral-ink">{t.list.notSent}</b>}
              <span className={data.unread ? 'font-semibold' : undefined}>{subject}</span>
              {shared && (
                <span className="ml-2 inline-flex items-center gap-1 text-grey">
                  <UsersIcon aria-hidden className="size-3.5" />
                  {shared}
                </span>
              )}
            </>
          }
          current={current}
          onOpen={onOpen}
          {...(selection && { selection: selection.rowPick(key) })}
          end={
            <>
              {data.unread && <Dot size={8} label={t.list.unread} />}
              {data.answered && !outgoing && (
                <ArrowBendUpLeftIcon role="img" aria-label={t.list.replied} className="size-4" />
              )}
              {data.flagged && !starHidden && (
                <StarIcon weight="fill" role="img" aria-label={t.list.starred} className="size-4" />
              )}
              {source && <Source icon={CloudIcon} label={source} />}
              <span>{date}</span>
            </>
          }
        />
      </List>
      {files.length > 0 && !compact && (
        <AttachmentChips
          className="pl-16"
          attachments={files.map((file) => ({
            id: file.id,
            name: file.name,
            kind: kindOfFile(file.contentType, file.name),
          }))}
          onOpen={onOpenFile}
          onDownloadAll={() => downloadAll(email)}
        />
      )}
    </>
  );
  return <li className="list-none">{wrap(content)}</li>;
}
