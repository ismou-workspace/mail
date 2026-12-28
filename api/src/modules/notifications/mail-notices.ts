import { fillPath, type NotificationInput } from '@ismou-workspace/contracts';
import { EMAIL_TYPE_ID, MAILBOX_TYPE_ID, type MailAddress } from '@ismou-workspace/mail-contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { WORDS, type Words } from '../../translations';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';

/** More than this many new emails at once make one notification. */
const ONE_EACH = 3;

export interface ArrivedEmail {
  id: string;
  from: MailAddress | null;
  subject: string;
  needsReply: boolean;
}

export interface MailNoticesOptions {
  appId: string;
  mailboxes: MailboxService;
  send: (input: NotificationInput) => Promise<unknown>;
}

const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1)}…` : text;

const messages = (of: (words: Words['notifications']) => { title: string; body: string }) => {
  const written = (words: Words['notifications']) => {
    const { title, body } = of(words);
    return { title: cut(title, 120), body: cut(body, 300) };
  };
  return { en: written(WORDS.en.notifications), fr: written(WORDS.fr.notifications) };
};

/**
 * What Mail tells a mailbox's owner: new emails, one that did not leave, a linked mailbox that
 * stopped answering. Only its owner: the app doesn't know who it is shared with.
 */
export function createMailNotices({ appId, mailboxes, send }: MailNoticesOptions) {
  const places = (mailbox: MailboxRow) => ({ providerId: appId, ownerId: mailbox.ownerId });

  function aboutEmail(mailbox: MailboxRow, id: string) {
    return {
      accountId: mailbox.ownerId,
      path: fillPath(MAIL_PAGE_PATHS.email, { ...places(mailbox), emailId: id }),
      tag: id,
      entity: { type: EMAIL_TYPE_ID, ...places(mailbox), id },
    };
  }

  function aboutMailbox(mailbox: MailboxRow) {
    return {
      accountId: mailbox.ownerId,
      path: fillPath(MAIL_PAGE_PATHS.mailbox, { ...places(mailbox), mailboxId: mailbox.id }),
      tag: mailbox.id,
      entity: { type: MAILBOX_TYPE_ID, ...places(mailbox), id: mailbox.id },
    };
  }

  return {
    /** Those the account sent itself say nothing. */
    newEmails(mailbox: MailboxRow, arrived: readonly ArrivedEmail[]): void {
      const own = new Set(
        mailboxes.owned(mailbox.ownerId).flatMap((row) => mailboxes.sendingAddresses(row)),
      );
      const fresh = arrived.filter(({ from }) => !from || !own.has(from.address.toLowerCase()));
      if (fresh.length > ONE_EACH) {
        void send({
          ...aboutMailbox(mailbox),
          level: fresh.some((email) => email.needsReply) ? 'important' : 'normal',
          messages: messages((words) => ({
            title: words.newEmails(fresh.length),
            body: mailbox.address,
          })),
        });
        return;
      }
      for (const email of fresh) {
        void send({
          ...aboutEmail(mailbox, email.id),
          level: email.needsReply ? 'important' : 'normal',
          messages: messages((words) => ({
            title: email.from?.name || email.from?.address || words.unknownSender,
            body: email.subject || words.noSubject,
          })),
        });
      }
    },

    sendFailed(mailbox: MailboxRow, email: { id: string; subject: string }): void {
      void send({
        ...aboutEmail(mailbox, email.id),
        level: 'important',
        messages: messages((words) => ({
          title: words.notSent,
          body: email.subject || words.noSubject,
        })),
      });
    },

    mailboxDown(mailbox: MailboxRow): void {
      void send({
        ...aboutMailbox(mailbox),
        level: 'important',
        messages: messages((words) => ({
          title: words.mailboxDown(mailbox.address),
          body: words.emailsMissing,
        })),
      });
    },
  };
}

export type MailNotices = ReturnType<typeof createMailNotices>;
