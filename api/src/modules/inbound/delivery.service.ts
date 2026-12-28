import type { MailAuthentication } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { EmailRepository } from '../emails/email.repository';
import { isCalendarFile, summarize } from '../emails/email-parsing';
import { needsReplyOf } from '../emails/needs-reply';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { ArrivedEmail } from '../notifications/mail-notices';
import { type PreferencesService, senderMatches } from '../preferences/preferences.service';

export interface Delivery {
  raw: Buffer;
  /** The mailboxes it goes to, each once. */
  mailboxes: readonly MailboxRow[];
  /** Filed as spam (DMARC's quarantine, the spam filter). */
  spam?: boolean;
  /** What the server found of the sender, when it checked. */
  authentication?: MailAuthentication | null;
  receivedAt?: Date;
  /** Its `From` was proven. */
  senderVerified?: boolean;
}

/** Whether a mailbox can take this many more bytes. */
export const hasRoomFor = (mailbox: MailboxRow, bytes: number) =>
  mailbox.quotaBytes === null || mailbox.usedBytes + bytes <= mailbox.quotaBytes;

/**
 * Files what arrives into the hosted mailboxes: their inbox, or their spam (as filtered, or
 * for a sender its owner blocked). One copy each, its words indexed, reported as it arrives.
 */
export function createDeliveryService({
  emails,
  mailboxes,
  preferences,
  changes,
  onArrival,
  onInvitation,
}: {
  emails: EmailRepository;
  mailboxes: MailboxService;
  preferences: PreferencesService;
  changes?: MailChanges;
  /** An email landed in a mailbox's inbox. */
  onArrival?: (mailbox: MailboxRow, email: ArrivedEmail) => void;
  /** An email carrying a calendar landed. */
  onInvitation?: (mailbox: MailboxRow, emailId: string) => void;
}) {
  return {
    async deliver({
      raw,
      mailboxes: targets,
      spam = false,
      authentication,
      receivedAt,
      senderVerified,
    }: Delivery): Promise<string[]> {
      const summary = await summarize(raw);
      if (authentication) summary.authentication = authentication;
      const ids: string[] = [];
      for (const mailbox of new Map(targets.map((target) => [target.id, target])).values()) {
        const blocked =
          summary.from !== null &&
          senderMatches(summary.from.address, preferences.get(mailbox.ownerId).blockedSenders);
        const folder =
          emails.folderByRole(mailbox.id, spam || blocked ? 'spam' : 'inbox') ??
          emails.folderByRole(mailbox.id, 'inbox');
        if (!folder) continue;
        const row = await emails.insert({
          mailboxId: mailbox.id,
          folderId: folder.id,
          raw,
          summary,
          receivedAt,
          senderVerified,
          expectsReply: needsReplyOf({
            ...summary,
            addresses: mailboxes.sendingAddresses(mailbox),
          }),
        });
        if (folder.role === 'inbox') onArrival?.(mailbox, row);
        if (spam || blocked) emails.update(row.id, { trashedAt: new Date() });
        changes?.emails(mailbox, 'created', row.id);
        if (summary.attachments.some(isCalendarFile)) onInvitation?.(mailbox, row.id);
        ids.push(row.id);
      }
      return ids;
    },

    /** A notice of the server's (a bounce) into a mailbox's inbox. */
    async notify(mailboxId: string, raw: Buffer): Promise<void> {
      const mailbox = mailboxes.find(mailboxId);
      if (!mailbox) return;
      await this.deliver({ raw, mailboxes: [mailbox] });
    },

    /** Refuses (507) a delivery a mailbox has no room for. */
    requireRoom(mailbox: MailboxRow, bytes: number): void {
      if (!hasRoomFor(mailbox, bytes)) {
        throw new HTTPException(507, { message: `${mailbox.address} is full.` });
      }
    },
  };
}

export type DeliveryService = ReturnType<typeof createDeliveryService>;
