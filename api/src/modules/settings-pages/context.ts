import type { CoreActivityClient } from '@ismou-workspace/app-server';
import type { MailChanges } from '../changes/mail-changes';
import type { DnsResolver } from '../dns/dns-resolver';
import type { DomainService } from '../domains/domain.service';
import type { ImapCheck } from '../imap/imap-check.service';
import type { LinkService } from '../links/link.service';
import type { MailboxService } from '../mailboxes/mailbox.service';
import type { OwnMailboxes } from '../mailboxes/own-mailboxes';
import type { OutboundService } from '../outbound/outbound.service';
import type { smtpCheck } from '../outbound/smtp-client';
import type { PreferencesService } from '../preferences/preferences.service';
import type { canConnect, smtpGreeting } from '../settings/server-checks';
import type { ServerSettingsService } from '../settings/server-settings.service';

/** What the settings pages read and change. */
export interface SettingsContext {
  mailboxes: MailboxService;
  own: OwnMailboxes;
  domains: DomainService;
  preferences: PreferencesService;
  links: LinkService;
  imapCheck: ImapCheck;
  settings: ServerSettingsService;
  outbound: OutboundService;
  activity: CoreActivityClient;
  changes: MailChanges;
  dns: DnsResolver;
  /** Outbound HTTP for the providers' autoconfig files. */
  webFetch: typeof globalThis.fetch;
  listener: () => { listening: boolean; error: string | null };
  canConnect?: typeof canConnect;
  smtpGreeting?: typeof smtpGreeting;
  smtpCheck: typeof smtpCheck;
}
