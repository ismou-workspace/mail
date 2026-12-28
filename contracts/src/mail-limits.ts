/** The largest email a provider takes or sends, attachments included (encoded). */
export const MAIL_MAX_EMAIL_BYTES = 35 * 1024 * 1024;
/** What an email's files may weigh before encoding. */
export const MAIL_FILES_MAX_BYTES = 25 * 1024 * 1024;
/** At most this many recipients (to, cc and bcc together) in one email. */
export const MAIL_RECIPIENTS_MAX = 100;
/** A list answers at most this many emails; `MAIL_LIST_DEFAULT` when `limit` says nothing. */
export const MAIL_LIST_MAX = 100;
export const MAIL_LIST_DEFAULT = 50;
/** At most this many addresses in a list's `with`. */
export const MAIL_LIST_WITH_MAX = 20;
/** At most this many emails in one `bulk` change. */
export const MAIL_BULK_MAX = 500;
/** The seconds a person may give themselves to undo a sending. */
export const MAIL_UNDO_SECONDS = [8, 15, 30] as const;
/** The days a person may have a mailbox's trash kept. */
export const MAIL_TRASH_DAYS = [7, 30] as const;
