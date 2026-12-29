import {
  createEntity,
  deleteEntity,
  entityTarget,
  invalidateEntities,
  useEntityProviders,
  useHasPermission,
  useUndoable,
} from '@ismou-workspace/app-react';
import { CONTACT_TYPE_ID, ContactSchema } from '@ismou-workspace/contacts-contracts';
import type { MailAddress } from '@ismou-workspace/mail-contracts';
import { Avatar, Button, Dialog, Facts, Menu, MenuHead, type MenuItem } from '@ismou-workspace/ui';
import {
  CopyIcon,
  ImageIcon,
  InfoIcon,
  MagnifyingGlassIcon,
  ProhibitIcon,
  UserIcon,
  UserPlusIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useMessages } from '../../translations';
import { displayName, formatRecipients } from '../compose/recipients';
import { faceOf, useContactsByAddress } from '../contacts/use-contacts-by-address';
import { useMailDates } from '../emails/mail-dates';
import type { EmailEntity } from '../emails/use-emails';
import type { MailboxEntity } from '../mailboxes/use-mailboxes';
import { useMailLocation } from '../places/use-mail-location';
import { useChangePreferences, useMailPreferences } from '../preferences/use-mail-preferences';
import { useFailure } from '../shell/use-failure';

/** Whether a sender is named by a list of addresses and domains. */
export function matchesRule(rules: readonly string[], address: string): boolean {
  const sender = address.toLowerCase();
  return rules.includes(sender) || rules.includes(sender.slice(sender.indexOf('@')));
}

/** "Name" into what a contact is made of. */
function namesOf(person: MailAddress) {
  const words = (person.name ?? person.address.split('@')[0] ?? '').trim().split(/\s+/);
  const lastName = words.length > 1 ? (words.pop() as string) : '';
  return { firstName: words.join(' '), lastName };
}

/** The sender's face and name, which opens what can be done about them. */
export function SenderMenu({
  email,
  mailbox,
  person,
  own,
  label,
  children,
  details,
  onDetails,
}: {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
  /** Who the menu is about: the sender, or the first recipient of an email sent. */
  person: MailAddress;
  /** The email is the mailbox's own. */
  own: boolean;
  /** The name shown beside the face. */
  label: string;
  /** The line under the name. */
  children: React.ReactNode;
  details: boolean;
  onDetails: (open: boolean) => void;
}) {
  const t = useMessages();
  const contacts = useContactsByAddress();
  const readable = useHasPermission(`${CONTACT_TYPE_ID}:read`);
  const writable = useHasPermission(`${CONTACT_TYPE_ID}:write`);
  const contactsProvider = useEntityProviders()?.find(
    (one) => one.type === CONTACT_TYPE_ID && one.provider.consented,
  )?.provider.id;
  const queryClient = useQueryClient();
  const { done } = useUndoable();
  const fail = useFailure();
  const preferences = useMailPreferences();
  const change = useChangePreferences();
  const { show } = useMailLocation();
  const address = person.address.toLowerCase();
  const name = displayName(person);
  const contact = contacts.get(address);

  const add = async () => {
    try {
      const { entity } = await createEntity(
        {
          type: CONTACT_TYPE_ID,
          providerId: contactsProvider as string,
          body: {
            ...namesOf(person),
            emails: [{ address: person.address, type: 'other', label: null }],
            company: null,
            birthday: null,
          },
        },
        ContactSchema,
      );
      await invalidateEntities(queryClient, CONTACT_TYPE_ID);
      done({
        message: t.reader.contactAdded(name),
        undo: async () => {
          await deleteEntity(entityTarget(entity));
          await invalidateEntities(queryClient, CONTACT_TYPE_ID);
        },
      });
    } catch (error) {
      fail(error);
    }
  };

  const shown = matchesRule(preferences.imageSenders, address);
  const blocked = matchesRule(preferences.blockedSenders, address);
  const items: MenuItem[] = [
    ...(readable && contact?.url
      ? [
          {
            id: 'contact',
            label: t.sender.view,
            icon: UserIcon,
            onSelect: () => window.location.assign(contact.url as string),
          },
        ]
      : readable && writable && contactsProvider && !contact
        ? [{ id: 'add', label: t.sender.add, icon: UserPlusIcon, onSelect: () => void add() }]
        : []),
    { id: 'details', label: t.sender.details, icon: InfoIcon, onSelect: () => onDetails(true) },
    {
      id: 'copy',
      label: t.sender.copy,
      icon: CopyIcon,
      onSelect: () => {
        void navigator.clipboard.writeText(person.address);
        done({ message: t.sender.copied });
      },
    },
    {
      id: 'search',
      label: own ? t.sender.withThem(name) : t.sender.fromThem(name),
      icon: MagnifyingGlassIcon,
      onSelect: () =>
        show({ id: 'search' }, { only: [], search: `${own ? 'to' : 'from'}:"${person.address}"` }),
    },
    ...(own || !address
      ? []
      : [
          'line' as const,
          {
            id: 'images',
            label: t.sender.images,
            icon: ImageIcon,
            checked: shown,
            onSelect: () =>
              void change({ imageSenders: shown ? { remove: address } : { add: address } }),
          },
          {
            id: 'block',
            label: blocked ? t.sender.unblock(name) : t.sender.block(name),
            icon: ProhibitIcon,
            onSelect: () =>
              void change(
                { blockedSenders: blocked ? { remove: address } : { add: address } },
                {
                  message: blocked ? t.sender.unblocked(name) : t.sender.blocked(name),
                  back: { blockedSenders: blocked ? { add: address } : { remove: address } },
                },
              ),
          },
        ]),
  ];

  return (
    <>
      <Menu
        items={items}
        header={
          <MenuHead
            media={{ person: { name, ...faceOf(contacts, person.address) } }}
            title={name}
            detail={person.address}
          />
        }
        trigger={
          <button
            type="button"
            className="flex min-w-0 items-center gap-3 rounded-inner p-1 text-left hoverable:bg-veil"
          >
            <Avatar name={name} size={44} {...faceOf(contacts, person.address)} />
            <span className="min-w-0">
              <b className="block truncate font-medium">{label}</b>
              <small className="block text-grey text-small">{children}</small>
            </span>
          </button>
        }
      />
      {details && <EmailDetails email={email} mailbox={mailbox} onClose={() => onDetails(false)} />}
    </>
  );
}

function EmailDetails({
  email,
  mailbox,
  onClose,
}: {
  email: EmailEntity;
  mailbox: MailboxEntity | undefined;
  onClose: () => void;
}) {
  const t = useMessages();
  const dates = useMailDates();
  const { data } = email;
  const facts = [
    ['from', t.reader.from, data.from ? formatRecipients([data.from]) : ''],
    ['to', t.reader.to, formatRecipients(data.to)],
    ['cc', t.reader.cc, formatRecipients(data.cc)],
    ['bcc', t.reader.bcc, formatRecipients(data.bcc)],
    ['date', t.reader.date, dates.full(data.date)],
    ['mailbox', t.reader.mailbox, mailbox?.data.address ?? ''],
    ['reply-to', t.reader.replyTo, formatRecipients(data.replyTo)],
  ].flatMap(([id, name, value]) =>
    value ? [{ id: id as string, name: name as string, value }] : [],
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t.sender.details}
      actions={
        <Button variant="ink" onClick={onClose}>
          {t.common.close}
        </Button>
      }
    >
      <Facts facts={facts} />
    </Dialog>
  );
}
