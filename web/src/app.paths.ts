import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';

/** Pages of the mail web client. */
export const MAIL_WEB_PATHS = {
  /** The messages of a folder (every inbox, unless the query names a mailbox). */
  home: '/',
  /** A mailbox, as other apps link to it: its inbox. */
  mailbox: MAIL_PAGE_PATHS.mailbox,
  /** The list with one message, of any provider, open in the reader beside it. */
  message: MAIL_PAGE_PATHS.message,
  /** The account's mailboxes and preferences. */
  settings: '/settings',
  /** The mail server, its domains and the mailboxes it hosts: administrators. */
  administration: '/settings/administration',
} as const;

/** Query parameters of the list, kept while a message is open, so a refresh restores the screen. */
export const MAIL_WEB_PARAMS = {
  /** The mailbox listed (`entityKey` of it); every mailbox when left out. */
  mailbox: 'mailbox',
  /** The folder listed: a folder id of the mailbox, or a role (`inbox`). */
  folder: 'folder',
  /** The search text. */
  search: 'q',
} as const;
