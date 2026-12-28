import type { ProviderCall, TypeProvider } from '@ismou-workspace/app-server';
import { appEndpoint, fillPath, type ProviderEntity } from '@ismou-workspace/contracts';
import {
  MAIL_INVITATION_OPERATIONS,
  MAIL_INVITATION_TYPE_ID,
  type MailInvitation,
} from '@ismou-workspace/mail-contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { EmailRepository } from '../emails/email.repository';
import { calendarOf } from '../emails/email-parsing';
import { imapMailboxOf } from '../imap/imap-backend';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { Backends } from '../providers/backends';
import type { EmailView } from '../providers/mail-backend';
import { requireMethod } from '../providers/provider-input';
import { oneAuthor } from './sender';

/** These file the invitations they receive in their own calendar. */
const FILES_ITSELF = ['imap.gmail.com', 'imap.googlemail.com'];
/** Where an email files nothing by itself. */
const UNFILED_ROLES = ['spam', 'trash', 'sent', 'drafts'];

const AddressSchema = z.email();

export interface InvitationProviderOptions {
  appId: string;
  appUrl: string;
  mailboxes: MailboxService;
  emails: EmailRepository;
  backends: Backends;
  /** Whether a linked mailbox's email is signed by its author (`createSenderCheck`). */
  signedBySender: (raw: Buffer) => Promise<boolean>;
}

/** `mail.invitation`: the calendar an email carries, its id the email's. */
export function createInvitationProvider({
  appId,
  appUrl,
  mailboxes,
  emails,
  backends,
  signedBySender,
}: InvitationProviderOptions): Record<string, TypeProvider> {
  const missing = () => new HTTPException(404, { message: 'No such invitation.' });

  async function invitationOf(
    call: ProviderCall,
    id: string,
  ): Promise<{ mailbox: MailboxRow; view: EmailView }> {
    const mailboxId = imapMailboxOf(id) ?? emails.find(id)?.mailboxId;
    const mailbox = mailboxId ? mailboxes.find(mailboxId) : undefined;
    if (!mailbox || mailbox.ownerId !== call.ownerId) throw missing();
    const { within } = call;
    if (within && (within.type !== MAIL_INVITATION_TYPE_ID || within.id !== id)) throw missing();
    const view = await backends.of(mailbox).read(id);
    if (!view?.data.invitation || view.data.draft) throw missing();
    return { mailbox, view };
  }

  async function rawOf(mailbox: MailboxRow, id: string): Promise<Buffer> {
    const raw = await backends.of(mailbox).raw(id);
    if (!raw) throw missing();
    return raw;
  }

  /** The role of the folder it lies in. */
  async function roleOf(mailbox: MailboxRow, view: EmailView): Promise<string | null> {
    const [folderId = ''] = view.data.folders;
    if (!imapMailboxOf(view.id)) return emails.findFolder(folderId)?.role ?? null;
    const folders = await backends.of(mailbox).folders();
    return folders.find((folder) => folder.id === folderId)?.role ?? null;
  }

  async function authenticated(mailbox: MailboxRow, view: EmailView): Promise<boolean> {
    const linked = Boolean(imapMailboxOf(view.id));
    if (!linked && !emails.find(view.id)?.senderVerified) return false;
    const raw = await rawOf(mailbox, view.id);
    if (!(await oneAuthor(raw))) return false;
    return linked ? signedBySender(raw).catch(() => false) : true;
  }

  async function dataOf(mailbox: MailboxRow, view: EmailView): Promise<MailInvitation> {
    const from = AddressSchema.safeParse(view.data.from?.address);
    const role = await roleOf(mailbox, view);
    return {
      from: from.success ? from.data : null,
      addresses: mailboxes
        .sendingAddresses(mailbox)
        .filter((address) => AddressSchema.safeParse(address).success)
        .slice(0, 50),
      authenticated: from.success && (await authenticated(mailbox, view)),
      autoFile:
        !UNFILED_ROLES.includes(role ?? '') && !FILES_ITSELF.includes(mailbox.imap?.host ?? ''),
    };
  }

  const provider: TypeProvider = {
    list: async () => [],

    async read(call, id): Promise<ProviderEntity> {
      const { mailbox, view } = await invitationOf(call, id);
      return {
        id,
        parentId: null,
        url: appEndpoint(
          appUrl,
          fillPath(MAIL_PAGE_PATHS.email, {
            providerId: appId,
            ownerId: call.ownerId,
            emailId: id,
          }),
        ),
        createdAt: view.createdAt.toISOString(),
        updatedAt: view.updatedAt.toISOString(),
        data: await dataOf(mailbox, view),
      };
    },

    operations: {
      async [MAIL_INVITATION_OPERATIONS.ics](call, id, request) {
        requireMethod(request, 'GET');
        const { mailbox } = await invitationOf(call, id);
        const ics = await calendarOf(await rawOf(mailbox, id));
        if (!ics) throw missing();
        return new Response(new Uint8Array(ics), {
          headers: {
            'content-type': 'text/calendar; charset=utf-8',
            'content-disposition': 'attachment; filename="invitation.ics"',
            'content-length': String(ics.length),
            'x-content-type-options': 'nosniff',
            'content-security-policy': "default-src 'none'; sandbox",
            'cache-control': 'private, no-store',
          },
        });
      },
    },
  };

  return { [MAIL_INVITATION_TYPE_ID]: provider };
}
