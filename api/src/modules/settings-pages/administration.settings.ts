import { isIP } from 'node:net';
import type {
  SettingsActionContext,
  SettingsCall,
  SettingsDefinition,
  SettingsListQuery,
  SettingsPageDefinition,
} from '@ismou-workspace/app-server';
import type {
  SettingsBlock,
  SettingsField,
  SettingsListItem,
  SettingsListPage,
  SettingsOverview,
  SettingsPage,
  SettingsStatus,
} from '@ismou-workspace/contracts';
import {
  HostnameSchema,
  MAIL_TLS_MODES,
  type MailTlsMode,
} from '@ismou-workspace/mail-contracts/api';
import { HTTPException } from 'hono/http-exception';
import { checkText, type Words } from '../../translations';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import type { QueueItem } from '../outbound/outbound.service';
import { checkServer, type MailServerChecks } from '../settings/server-checks';
import { addressFields, addressOf } from './address';
import {
  dateTimeOf,
  formAction,
  labelOf,
  MB,
  refuse,
  secretOf,
  settingsChanged,
  sizeOf,
  textOf,
  wordsOf,
} from './common';
import type { SettingsContext } from './context';
import { createDomainSettings, domainState } from './domain.settings';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECIPIENT_LIMITS = [100, 500, 2000, 10_000];
const EMAIL_LIMITS = [10, 25, 35].map((size) => size * MB);
const ALIASES_MAX = 50;
const ALLOWED_HOSTS_MAX = 20;

/** A server name or address; `undefined` for anything more. */
function hostOf(value: string): string | undefined {
  const text = value.trim().toLowerCase().replace(/\.$/, '');
  if (!text || /[\s/\\@?#]/.test(text)) return undefined;
  if (isIP(text)) return text;
  try {
    const url = new URL(`https://${text}`);
    return url.port === '' && url.pathname === '/' ? url.hostname : undefined;
  } catch {
    return undefined;
  }
}
const PAGE_SIZE = 100;
/** Mailboxes the main page shows before leading to them all. */
const FIRST_MAILBOXES = 5;

/** The choices of a limit, the stored value among them: nothing changes by itself. */
const choicesWith = (choices: readonly number[], stored: number) =>
  [...new Set([...choices, stored])].sort((left, right) => left - right);

/** The mail server's settings, its queue and the mailboxes it hosts. */
export function createAdministrationSettings(context: SettingsContext): SettingsDefinition {
  const {
    settings,
    outbound,
    mailboxes,
    own,
    domains,
    dns,
    listener,
    activity,
    canConnect,
    smtpGreeting,
    smtpCheck,
  } = context;
  const domain = createDomainSettings(context, 'administration');

  async function runChecks(): Promise<MailServerChecks> {
    const checks = await checkServer(settings.get(), {
      dns,
      listener: listener(),
      canConnect,
      smtpGreeting,
      smtpCheck,
    });
    settings.saveChecks(checks);
    return checks;
  }

  /** The last checks, run again once a day old. */
  async function currentChecks(): Promise<MailServerChecks> {
    const stored = settings.storedChecks();
    return stored && Date.now() - Date.parse(stored.checkedAt) < DAY_MS ? stored : runChecks();
  }

  const failed = (checks: MailServerChecks | null, ...ids: string[]) =>
    checks?.checks.some((check) => ids.includes(check.id) && check.status === 'error') ?? false;

  function checkStatus(words: Words, status: keyof Words['server']['status']): SettingsStatus {
    const tones = {
      ok: 'success',
      warning: 'warning',
      error: 'danger',
      skipped: 'neutral',
    } as const;
    return { tone: tones[status], label: words.server.status[status] };
  }

  const recheck = (words: Words) => ({ id: 'run-checks', label: words.server.checkAgain });

  function checksBlocks(call: SettingsCall, checks: MailServerChecks): SettingsBlock[] {
    const words = wordsOf(call);
    const port = settings.get().smtpPort;
    return [
      ...(failed(checks, 'listener')
        ? [
            {
              block: 'notice' as const,
              tone: 'danger' as const,
              title: words.server.notReceivingTitle,
              text: words.server.forwardPort(port),
              action: recheck(words),
            },
          ]
        : []),
      {
        block: 'section',
        title: words.server.checked(dateTimeOf(new Date(checks.checkedAt), call.locale)),
        fields: checks.checks.map(
          (check): SettingsField => ({
            kind: 'info',
            id: `check-${check.id}`,
            label: words.server.checks[check.id],
            value: words.server.status[check.status],
            status: checkStatus(words, check.status),
            hint: checkText(check.message, call.locale).slice(0, 2000),
          }),
        ),
        actions: [recheck(words)],
      },
    ];
  }

  function deliveryForm(words: Words): SettingsField[] {
    const { outbound: mode, relay } = settings.get();
    const relayed = { field: 'outbound', in: ['relay'] };
    return [
      {
        kind: 'choice',
        id: 'outbound',
        label: words.server.delivery,
        hint: words.server.relayHint,
        value: mode,
        options: [
          { value: 'direct', label: words.server.direct },
          { value: 'relay', label: words.server.relay },
        ],
      },
      {
        kind: 'text',
        id: 'host',
        label: words.connect.host,
        format: 'host',
        value: relay?.host ?? '',
        required: true,
        when: relayed,
      },
      {
        kind: 'number',
        id: 'port',
        label: words.connect.port,
        value: relay?.port ?? 587,
        min: 1,
        max: 65_535,
        required: true,
        when: relayed,
      },
      {
        kind: 'choice',
        id: 'security',
        label: words.connect.security,
        value: relay?.security ?? 'starttls',
        options: [
          { value: 'tls', label: 'TLS' },
          { value: 'starttls', label: 'STARTTLS' },
          { value: 'none', label: words.connect.none },
        ],
        when: relayed,
      },
      {
        kind: 'text',
        id: 'username',
        label: words.connect.username,
        value: relay?.username ?? '',
        when: relayed,
      },
      {
        kind: 'secret',
        id: 'password',
        label: words.connect.password,
        set: Boolean(relay?.password),
        when: relayed,
      },
    ];
  }

  function sendingSection(words: Words): SettingsBlock {
    const current = settings.get();
    const relay = current.outbound === 'relay' ? current.relay : null;
    return {
      block: 'section',
      title: words.server.sending,
      fields: [
        {
          kind: 'info',
          id: 'delivery',
          label: words.server.delivery,
          value: relay ? `${words.server.relay} (${relay.host})` : words.server.direct,
        },
        {
          kind: 'text',
          id: 'hostname',
          label: words.server.serverName,
          hint: words.server.serverNameHint,
          format: 'host',
          value: current.hostnameSet ? (current.hostname ?? '') : '',
          ...(current.hostname && { placeholder: current.hostname }),
        },
        {
          kind: 'info',
          id: 'incoming-port',
          label: words.server.incomingPort,
          value: String(current.smtpPort),
        },
      ],
      actions: [
        formAction(
          { id: 'set-delivery', label: words.server.changeDelivery },
          deliveryForm(words),
          {
            submit: words.server.changeDelivery,
          },
        ),
      ],
    };
  }

  const queueStatus = (words: Words, item: QueueItem): SettingsStatus => {
    const states = item.recipients.map(({ state }) => state);
    if (states.includes('failed')) return { tone: 'danger', label: words.server.states.rejected };
    if (states.includes('deferred')) return { tone: 'warning', label: words.server.states.delayed };
    return { tone: 'neutral', label: words.server.states.waiting };
  };

  const subjectOf = (words: Words, item: QueueItem) =>
    labelOf(item.subject || words.notifications.noSubject);

  const nextAttemptOf = (call: SettingsCall, item: QueueItem) =>
    item.nextAttemptAt ? dateTimeOf(new Date(item.nextAttemptAt), call.locale) : '—';

  function queueList(call: SettingsCall): SettingsBlock {
    const words = wordsOf(call);
    return {
      block: 'list',
      id: 'queue',
      title: words.server.queue,
      note: words.server.queueNote,
      items: outbound
        .list()
        .items.slice(0, PAGE_SIZE)
        .map((item) => ({
          id: item.id,
          title: subjectOf(words, item),
          description: words.server.queued(item.from, item.attempts, nextAttemptOf(call, item)),
          status: queueStatus(words, item),
          to: { page: 'queue-item', of: item.id },
        })),
      empty: { title: words.server.noneWaiting },
    };
  }

  function domainList(call: SettingsCall): SettingsBlock {
    const words = wordsOf(call);
    const named = settings.get().hostname !== null;
    return {
      block: 'list',
      id: 'domains',
      title: words.server.domains,
      items: domains
        .list()
        .slice(0, PAGE_SIZE)
        .map((entry) => ({
          id: entry.id,
          title: labelOf(entry.name),
          // An account's name is the core's to say: its picture does.
          ...(entry.ownerId
            ? { media: { account: entry.ownerId } }
            : { media: { icon: 'globe' }, description: words.server.thisServers }),
          status: domainState(words, entry, named),
          to: { page: 'domain', of: entry.id },
        })),
      empty: { title: words.account.noDomain },
      actions: [domain.addAction(words, call.accountId)],
    };
  }

  function createMailboxAction(words: Words) {
    const verified = domains.verified();
    return formAction(
      {
        id: 'create-mailbox',
        label: words.server.newMailbox,
        icon: 'plus',
        disabled: verified.length === 0 ? words.address.noDomain : undefined,
      },
      [
        { kind: 'account', id: 'owner', label: words.server.owner, value: [], required: true },
        ...addressFields(words, verified),
        {
          kind: 'number',
          id: 'quota',
          label: words.server.storageLimit,
          unit: 'bytes',
          value: null,
          min: MB,
        },
        {
          kind: 'texts',
          id: 'aliases',
          label: words.server.otherAddresses,
          hint: words.server.otherAddressesHint,
          format: 'email',
          value: [],
          max: ALIASES_MAX,
        },
      ],
      { submit: words.address.create, text: words.server.newMailboxHint },
    );
  }

  function mailboxItem(call: SettingsCall, row: MailboxRow, details: boolean): SettingsListItem {
    const words = wordsOf(call);
    const used = sizeOf(row.usedBytes, call.locale);
    const item = {
      id: row.id,
      title: labelOf(row.address),
      media: { account: row.ownerId },
      description: used,
    };
    if (!details) return { ...item, to: { page: 'mailboxes' } };
    return {
      ...item,
      details: [
        {
          block: 'section',
          fields: [
            {
              kind: 'texts',
              id: 'aliases',
              label: words.server.otherAddresses,
              hint: words.server.otherAddressesHint,
              format: 'email',
              value: row.aliases,
              max: ALIASES_MAX,
            },
            {
              kind: 'number',
              id: 'quota',
              label: words.server.storageLimit,
              unit: 'bytes',
              value: row.quotaBytes,
              min: MB,
            },
          ],
        },
        ...(row.quotaBytes
          ? [
              {
                block: 'meter' as const,
                label: words.mailbox.storage,
                value: row.usedBytes,
                max: row.quotaBytes,
                text: words.mailbox.usedOf(used, sizeOf(row.quotaBytes, call.locale)),
              },
            ]
          : []),
      ],
      actions: [
        {
          id: 'delete-mailbox',
          label: words.mailbox.deleteLabel,
          tone: 'danger',
          password: true,
          confirm: {
            title: words.mailbox.deleteTitle(row.address),
            text: words.server.deleteText,
            label: words.mailbox.deleteLabel,
          },
        },
      ],
    };
  }

  const hostedByAddress = () =>
    mailboxes.hosted().sort((left, right) => left.address.localeCompare(right.address));

  function mailboxPage(call: SettingsCall & SettingsListQuery): SettingsListPage {
    const query = call.query?.trim().toLowerCase() ?? '';
    const rows = hostedByAddress().filter((row) =>
      [row.address, ...row.aliases].some((address) => address.includes(query)),
    );
    const from = Number(call.cursor ?? 0);
    return {
      items: rows.slice(from, from + PAGE_SIZE).map((row) => mailboxItem(call, row, true)),
      ...(rows.length > from + PAGE_SIZE && { cursor: String(from + PAGE_SIZE) }),
    };
  }

  function mailboxSummary(call: SettingsCall): SettingsBlock {
    const words = wordsOf(call);
    const rows = hostedByAddress();
    const first = rows.slice(0, FIRST_MAILBOXES).map((row) => mailboxItem(call, row, false));
    return {
      block: 'list',
      id: 'hosted',
      title: words.server.mailboxes,
      items:
        rows.length > FIRST_MAILBOXES
          ? [...first, { id: 'all', title: words.server.allMailboxes, to: { page: 'mailboxes' } }]
          : first,
      empty: { title: words.server.noMailbox },
      actions: [createMailboxAction(words)],
    };
  }

  function networkSection(words: Words): SettingsBlock {
    return {
      block: 'section',
      title: words.server.network,
      note: words.server.networkNote,
      fields: [
        {
          kind: 'texts',
          id: 'allowed-hosts',
          label: words.server.allowedHosts,
          format: 'host',
          max: ALLOWED_HOSTS_MAX,
          value: settings.get().allowedHosts,
        },
      ],
    };
  }

  function limitsSection(words: Words, locale: 'en' | 'fr'): SettingsBlock {
    const current = settings.get();
    const numbers = new Intl.NumberFormat(locale);
    return {
      block: 'section',
      title: words.server.limits,
      fields: [
        {
          kind: 'toggle',
          id: 'account-domains',
          label: words.server.accountDomains,
          hint: words.server.accountDomainsHint,
          value: current.accountDomains,
        },
        {
          kind: 'choice',
          id: 'daily-recipients',
          label: words.server.dailyRecipients,
          value: String(current.dailyRecipientLimit),
          options: choicesWith(RECIPIENT_LIMITS, current.dailyRecipientLimit).map((limit) => ({
            value: String(limit),
            label: numbers.format(limit),
          })),
        },
        {
          kind: 'choice',
          id: 'max-email',
          label: words.server.maxEmail,
          value: String(current.maxEmailBytes),
          options: choicesWith(EMAIL_LIMITS, current.maxEmailBytes).map((limit) => ({
            value: String(limit),
            label: sizeOf(limit, locale),
          })),
        },
      ],
    };
  }

  async function saveSetting(
    call: SettingsCall,
    change: Parameters<typeof settings.update>[0],
    field: string,
  ): Promise<void> {
    await settings.update(change);
    settingsChanged(activity, call.accountId, field);
  }

  const main: SettingsPageDefinition = {
    async page(call): Promise<SettingsPage> {
      const words = wordsOf(call);
      return {
        title: words.mail,
        blocks: [
          ...checksBlocks(call, await currentChecks()),
          sendingSection(words),
          queueList(call),
          domainList(call),
          mailboxSummary(call),
          limitsSection(words, call.locale),
          networkSection(words),
        ],
      };
    },
    fields: {
      async hostname(call) {
        const value = String(call.value).trim();
        const parsed = HostnameSchema.safeParse(value);
        if (value && !parsed.success) throw refuse('hostname', wordsOf(call).connect.enterServer);
        await saveSetting(call, { hostname: value ? parsed.data : null }, 'hostname');
      },
      async 'allowed-hosts'(call) {
        const hosts = (call.value as string[]).map(hostOf);
        if (hosts.some((host) => host === undefined) || hosts.length > ALLOWED_HOSTS_MAX) {
          throw refuse('allowed-hosts', wordsOf(call).connect.enterServer);
        }
        await saveSetting(call, { allowedHosts: [...new Set(hosts as string[])] }, 'allowed-hosts');
      },
      async 'account-domains'(call) {
        await saveSetting(call, { accountDomains: call.value === true }, 'account-domains');
      },
      async 'daily-recipients'(call) {
        await saveSetting(call, { dailyRecipientLimit: Number(call.value) }, 'daily-recipients');
      },
      async 'max-email'(call) {
        await saveSetting(call, { maxEmailBytes: Number(call.value) }, 'max-email');
      },
    },
  };

  /** The hosted mailbox a list's item names. */
  function hosted(call: SettingsCall, id: string | undefined): MailboxRow {
    const row = id ? mailboxes.find(id) : undefined;
    if (row?.source !== 'hosted') {
      throw new HTTPException(404, { message: wordsOf(call).server.unknownMailbox });
    }
    return row;
  }

  /** Refuses other addresses the mailbox can't take. */
  function checkAliases(words: Words, aliases: string[], mailboxId?: string): string[] {
    return aliases.map((alias) => {
      const address = alias.trim().toLowerCase();
      const name = address.slice(address.lastIndexOf('@') + 1);
      if (!domains.findByName(name)) throw refuse('aliases', words.address.noDomain);
      const taken = mailboxes.hostedOf(address);
      if (taken && taken.id !== mailboxId) throw refuse('aliases', words.address.taken);
      return address;
    });
  }

  const mailboxesPage: SettingsPageDefinition = {
    page(call): SettingsPage {
      const words = wordsOf(call);
      return {
        title: words.server.mailboxes,
        blocks: [
          {
            block: 'list',
            id: 'mailboxes',
            search: true,
            ...mailboxPage(call),
            empty: { title: words.server.noMailbox },
            actions: [createMailboxAction(words)],
          },
        ],
      };
    },
    lists: { mailboxes: mailboxPage },
    fields: {
      'mailboxes/aliases'(call) {
        const row = hosted(call, call.item);
        const aliases = checkAliases(wordsOf(call), call.value as string[], row.id);
        mailboxes.updateHosted(row.id, { aliases });
        settingsChanged(activity, call.accountId, 'aliases');
      },
      'mailboxes/quota'(call) {
        const row = hosted(call, call.item);
        const quotaBytes = call.value === null ? null : Math.round(Number(call.value));
        mailboxes.updateHosted(row.id, { quotaBytes });
        settingsChanged(activity, call.accountId, 'quota');
      },
    },
  };

  /** What still waits under an id. */
  function queued(call: SettingsCall): QueueItem {
    const item = outbound.list().items.find(({ id }) => id === call.of);
    if (!item) throw new HTTPException(404, { message: wordsOf(call).server.removedFromQueue });
    return item;
  }

  const queueItemPage: SettingsPageDefinition = {
    page(call): SettingsPage {
      const words = wordsOf(call);
      const item = queued(call);
      const fact = (id: string, label: string, value: string): SettingsField => ({
        kind: 'info',
        id,
        label,
        value: value.slice(0, 2000),
      });
      return {
        title: subjectOf(words, item),
        blocks: [
          {
            block: 'section',
            fields: [
              fact('from', words.server.from, item.from),
              fact('subject', words.server.subject, item.subject),
              fact('attempts', words.server.attempts, String(item.attempts)),
              fact('next', words.server.nextAttempt, nextAttemptOf(call, item)),
            ],
          },
          {
            block: 'list',
            id: 'recipients',
            title: words.server.recipients,
            items: item.recipients.slice(0, PAGE_SIZE).map((recipient) => ({
              id: recipient.address,
              title: labelOf(recipient.address),
              ...(recipient.lastError && { description: recipient.lastError.slice(0, 2000) }),
              status: queueStatus(words, { ...item, recipients: [recipient] }),
            })),
          },
          {
            block: 'section',
            actions: [
              { id: 'retry', label: words.server.tryAgain },
              {
                id: 'stop-trying',
                label: words.server.stopTrying,
                tone: 'danger',
                confirm: {
                  title: words.server.stopTitle,
                  text: words.server.stopText,
                  label: words.server.stopTrying,
                },
              },
            ],
          },
        ],
      };
    },
  };

  async function setDelivery(call: SettingsActionContext) {
    const words = wordsOf(call);
    if (textOf(call.input, 'outbound') !== 'relay') {
      await saveSetting(call, { outbound: 'direct' }, 'outbound');
      return { message: words.server.nowDirect };
    }
    const host = HostnameSchema.safeParse(textOf(call.input, 'host'));
    if (!host.success) throw refuse('host', words.connect.enterServer);
    const port = Number(call.input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw refuse('port', words.connect.enterServer);
    }
    const security = textOf(call.input, 'security') as MailTlsMode;
    if (!MAIL_TLS_MODES.includes(security)) throw refuse('security', words.connect.enterServer);
    const username = textOf(call.input, 'username') || null;
    const current = settings.get().relay;
    // A kept password is only good for the server it was typed for.
    const password =
      secretOf(call.input, 'password') ||
      (current?.host === host.data ? (current.password ?? '') : '');
    const failure = await smtpCheck({
      host: host.data,
      port,
      security,
      name: settings.hostname(),
      auth: username && password ? { user: username, pass: password } : undefined,
      requireTls: security !== 'none',
      timeoutMs: 15_000,
    });
    if (failure !== null) throw refuse('host', labelOf(failure));
    await saveSetting(
      call,
      {
        outbound: 'relay',
        relay: { host: host.data, port, security, username, ...(password && { password }) },
      },
      'outbound',
    );
    return { message: words.server.nowRelay };
  }

  async function overview(call: SettingsCall): Promise<SettingsOverview> {
    const words = wordsOf(call);
    // The overview is read often: what the last checks found, without running them.
    const checks = settings.storedChecks();
    const receiving = !failed(checks, 'listener', 'outbound-port');
    const waiting = outbound.list().items.length;
    const doubtful = checks?.checks.some(
      ({ status }) => status === 'error' || status === 'warning',
    );
    const summary = !receiving
      ? words.server.notReceivingSummary
      : waiting > 0
        ? words.server.waitingCount(waiting)
        : words.server.works;
    const field = (id: string, label: string) => ({ label, page: 'main', field: id });
    return {
      summary,
      ...((!receiving || doubtful) && {
        attention: receiving
          ? { tone: 'warning', label: words.account.toReview }
          : { tone: 'danger', label: words.server.notReceiving },
      }),
      entries: [
        field('hostname', words.server.serverName),
        field('set-delivery', words.server.delivery),
        field('account-domains', words.server.accountDomains),
        field('daily-recipients', words.server.dailyRecipients),
        field('max-email', words.server.maxEmail),
        field('allowed-hosts', words.server.allowedHosts),
        { label: words.server.mailboxes, page: 'mailboxes' },
        ...domains
          .list()
          .slice(0, 400)
          .map((entry) => ({ label: labelOf(entry.name), page: 'domain', of: entry.id })),
      ],
    };
  }

  return {
    overview,
    pages: {
      main,
      mailboxes: mailboxesPage,
      'queue-item': queueItemPage,
      domain: domain.page,
    },
    actions: {
      ...domain.actions,
      async 'run-checks'(call) {
        const checks = await runChecks();
        const words = wordsOf(call);
        return {
          message: words.server.checked(dateTimeOf(new Date(checks.checkedAt), call.locale)),
        };
      },
      'set-delivery': setDelivery,
      async retry(call) {
        await outbound.retry(queued(call).id);
        return {};
      },
      async 'stop-trying'(call) {
        await outbound.cancel(queued(call).id);
        return { message: wordsOf(call).server.removedFromQueue, goTo: { page: 'main' } };
      },
      'create-mailbox'(call) {
        const words = wordsOf(call);
        const [ownerId] = Array.isArray(call.input.owner) ? (call.input.owner as string[]) : [];
        if (!ownerId) throw refuse('owner', words.server.owner);
        const fields = addressOf(words, mailboxes, domains.verified(), call.input);
        const aliases = Array.isArray(call.input.aliases) ? (call.input.aliases as string[]) : [];
        const checked = checkAliases(words, aliases);
        const quota = call.input.quota;
        const row = mailboxes.createHosted(
          {
            ownerId,
            ...fields,
            quotaBytes: typeof quota === 'number' ? Math.round(quota) : null,
          },
          call.accountId,
        );
        if (checked.length > 0) mailboxes.updateHosted(row.id, { aliases: checked });
        return { message: words.server.mailboxCreated };
      },
      'delete-mailbox': {
        password: true,
        async run(call) {
          await own.remove(hosted(call, call.item), call.accountId);
          return { message: wordsOf(call).mailbox.deleted };
        },
      },
    },
  };
}
