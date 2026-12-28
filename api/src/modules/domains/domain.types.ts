import type {
  MailAddressPolicy,
  MailDnsHost,
  MailDnsRecord,
  MailDomainStatus,
} from '@ismou-workspace/mail-contracts/api';

/** A domain as its settings pages show it. */
export interface MailDomain {
  id: string;
  name: string;
  /** The account it belongs to; `null`: the platform's, its addresses per `addressPolicy`. */
  ownerId: string | null;
  /** The zone its records go in (`example.co.uk` for `mail.example.co.uk`). */
  zone: string;
  /** Where its DNS is managed, when its name servers are known ones. */
  dnsHost: MailDnsHost | null;
  status: MailDomainStatus;
  addressPolicy: MailAddressPolicy;
  /** The mailbox `postmaster@` and `abuse@` go to (the RFCs require them), or none yet. */
  postmasterMailboxId: string | null;
  dkimSelector: string;
  records: MailDnsRecord[];
  /** How many mailboxes it has. */
  mailboxes: number;
  checkedAt: string | null;
  verifiedAt: string | null;
  /** Since when a check fails: sending stops `MAIL_DOMAIN_GRACE_HOURS` later. */
  failingSince: string | null;
  createdAt: string;
}

export interface MailDomainCreation {
  name: string;
  /** The platform's domain rather than the account's own: administrators only. */
  platform?: boolean;
  /** Who makes addresses on a platform's domain (an account's own: its owner). */
  addressPolicy?: MailAddressPolicy;
}

export interface MailDomainChange {
  addressPolicy?: MailAddressPolicy;
  postmasterMailboxId?: string | null;
}
