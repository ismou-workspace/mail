import type { EmailEntity } from '../emails/use-emails';

export const FACETS = ['all', 'unread', 'attachments', 'starred', 'me'] as const;
export type FacetId = (typeof FACETS)[number];

/** Whether a result is of a family; `own` are the addresses of the mailboxes. */
export function isOfFacet(facet: FacetId, email: EmailEntity, own: ReadonlySet<string>): boolean {
  switch (facet) {
    case 'all':
      return true;
    case 'unread':
      return email.data.unread;
    case 'attachments':
      return email.data.attachments.some((one) => !one.inline);
    case 'starred':
      return email.data.flagged;
    case 'me':
      return own.has(email.data.from?.address.toLowerCase() ?? '');
  }
}
