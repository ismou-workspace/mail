import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { OPEN_LINK_PATH } from './features/reader/email-html';

/** Pages of the mail web client. */
export const MAIL_WEB_PATHS = {
  inbox: '/',
  starred: '/starred',
  sent: '/sent',
  folders: '/folders',
  archive: '/archive',
  drafts: '/drafts',
  scheduled: '/scheduled',
  spam: '/spam',
  trash: '/trash',
  /** A folder of the person's, by its path: `/folders/Work/Invoices`. */
  folder: '/folders/*',
  search: '/search',
  email: MAIL_PAGE_PATHS.email,
  mailbox: MAIL_PAGE_PATHS.mailbox,
  access: `${MAIL_PAGE_PATHS.mailbox}/access`,
  /** The Inbox with the composer open, filled from the address. */
  compose: '/compose',
  openLink: OPEN_LINK_PATH,
} as const;

/** Query parameters the client keeps on every path, so a refresh restores the screen. */
export const MAIL_WEB_PARAMS = {
  /** `entityKey` of the one mailbox shown. */
  mailbox: 'mailbox',
  /** `unread`, `attachments`, `reply`, comma separated. */
  only: 'only',
  search: 'q',
  /** On an email: the path of the list beside it. */
  in: 'in',
} as const;
