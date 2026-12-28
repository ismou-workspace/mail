import type {
  SettingsCall,
  SettingsDefinition,
  SettingsPageDefinition,
} from '@ismou-workspace/app-server';
import type {
  SettingsAction,
  SettingsBlock,
  SettingsPage,
  SettingsScope,
  SettingsStatus,
} from '@ismou-workspace/contracts';
import {
  HostnameSchema,
  MAIL_ADDRESS_POLICIES,
  MAIL_DOMAIN_GRACE_HOURS,
  MAIL_MAX_ACCOUNT_DOMAINS,
  type MailAddressPolicy,
  type MailDnsRecord,
} from '@ismou-workspace/mail-contracts/api';
import { HTTPException } from 'hono/http-exception';
import type { Words } from '../../translations';
import { checkText } from '../../translations';
import type { MailDomain } from '../domains/domain.types';
import { addressAction, addressFields } from './address';
import { dateOf, formAction, labelOf, refuse, settingsChanged, textOf, wordsOf } from './common';
import type { SettingsContext } from './context';
import { isServerRecord, relativeName, zoneFile } from './dns-zone';

/** How often a page asking for itself checks the records again. */
const CHECK_INTERVAL_MS = 10_000;

/**
 * A domain as people paste it, down to its name: `https://www.example.org/contact` and
 * `ada@example.org` both mean a domain.
 */
export function domainNameOf(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^[^@/]*@/, '')
    .replace(/[/?#:].*$/, '')
    .replace(/\.$/, '');
}

/** Where a domain stands, as lists and notices say it. */
export function domainState(words: Words, domain: MailDomain, named: boolean): SettingsStatus {
  const states = words.domain.states;
  if (domain.status === 'degraded') return { tone: 'danger', label: states.attention };
  if (domain.status === 'pending') {
    return named
      ? { tone: 'warning', label: states.incomplete }
      : { tone: 'neutral', label: states.pending };
  }
  const improve = domain.records.some(
    (record) =>
      !record.required &&
      !isServerRecord(record) &&
      (record.status === 'warning' || record.status === 'error'),
  );
  return improve
    ? { tone: 'info', label: states.improve }
    : { tone: 'success', label: states.ready };
}

function recordStatus(words: Words, record: MailDnsRecord): SettingsStatus | undefined {
  if (record.status === 'ok') return { tone: 'success', label: words.domain.status.ok };
  if (record.status === 'warning') return { tone: 'info', label: words.domain.status.warning };
  if (record.status === 'skipped') return undefined;
  const missing = record.found.length === 0;
  return { tone: 'danger', label: words.domain.status[missing ? 'missing' : 'wrong'] };
}

/** The records as a block, their names within the zone (`short`) or in full. */
function recordsBlock(
  call: SettingsCall,
  domain: MailDomain,
  records: readonly MailDnsRecord[],
  short: boolean,
): SettingsBlock {
  const words = wordsOf(call);
  return {
    block: 'records',
    records: records.map((record, index) => {
      const failing = record.status === 'error' || record.status === 'warning';
      const note = failing
        ? [
            record.message && checkText(record.message, call.locale),
            record.found.length > 0 && words.domain.foundNow(record.found.join(' ')),
          ]
            .filter(Boolean)
            .join(' ')
        : '';
      return {
        id: `${record.kind}-${index}`,
        purpose: words.domain.purposes[record.kind],
        status: recordStatus(words, record),
        ...(note && { note: note.slice(0, 2_000) }),
        parts: [
          { name: words.domain.type, value: record.type },
          {
            name: words.domain.host,
            value: short ? relativeName(record.name, domain.zone) : record.name,
          },
          ...(record.priority === null
            ? []
            : [{ name: words.domain.priority, value: String(record.priority) }]),
          { name: words.domain.value, value: record.value },
        ],
      };
    }),
    copyAll: zoneFile(domain, records),
  };
}

/**
 * A domain's page, in both scopes, and what is done with domains. Administrators see every
 * domain, an account's own only to read.
 */
export function createDomainSettings(context: SettingsContext, scope: SettingsScope) {
  const { domains, mailboxes, settings, activity } = context;
  const administration = scope === 'administration';

  /** Whether the server has a name, and accounts may add domains of their own. */
  const mayAdd = () =>
    administration || (settings.get().hostname !== null && settings.get().accountDomains);

  /** The domain a call is about: the account's own, or any for administrators. */
  function reached(call: SettingsCall) {
    const row = call.of ? domains.find(call.of) : undefined;
    if (!row || (!administration && row.ownerId !== call.accountId)) {
      throw new HTTPException(404, { message: wordsOf(call).gone.domain });
    }
    return row;
  }

  /** The same, for what only its owner changes: administrators change the server's own too. */
  function managed(call: SettingsCall) {
    const row = reached(call);
    if (row.ownerId !== null && row.ownerId !== call.accountId) {
      throw new HTTPException(403, { message: wordsOf(call).domain.ownerOnly });
    }
    return row;
  }

  const owned = (accountId: string) => domains.list({ id: accountId, administrator: false });

  /** What opens the form of a new domain. */
  function addAction(words: Words, accountId: string): SettingsAction {
    const count = administration ? 0 : owned(accountId).length;
    return formAction(
      {
        id: 'add-domain',
        label: words.domain.add,
        icon: 'plus',
        disabled:
          count >= MAIL_MAX_ACCOUNT_DOMAINS
            ? words.domain.maximum(MAIL_MAX_ACCOUNT_DOMAINS)
            : undefined,
      },
      [
        {
          kind: 'text',
          id: 'name',
          label: words.domain.name,
          format: 'host',
          hint: administration
            ? words.domain.mustOwn
            : `${words.domain.mustOwn} ${words.domain.added(count, MAIL_MAX_ACCOUNT_DOMAINS)}`,
          value: '',
          required: true,
        },
        ...(administration ? [policyField(words, 'administrators')] : []),
      ],
      { submit: words.domain.add },
    );
  }

  const policyField = (words: Words, value: MailAddressPolicy) => ({
    kind: 'choice' as const,
    id: 'address-policy',
    label: words.domain.whoCreates,
    value,
    options: MAIL_ADDRESS_POLICIES.map((policy) => ({
      value: policy,
      label: words.domain[policy],
    })),
  });

  function standingNotice(call: SettingsCall, domain: MailDomain, named: boolean): SettingsBlock[] {
    const words = wordsOf(call);
    if (!named) {
      return [
        {
          block: 'notice',
          tone: 'warning',
          title: words.domain.noName,
          ...(administration
            ? {
                action: {
                  id: 'name-server',
                  label: words.domain.nameServer,
                  to: { page: 'main' },
                },
              }
            : { text: words.domain.noNamePerson }),
        },
      ];
    }
    if (domain.status === 'pending') {
      const required = domain.records.filter(
        (record) => record.required && !isServerRecord(record),
      );
      const found = required.filter(({ status }) => status === 'ok' || status === 'warning');
      return [
        {
          block: 'notice',
          tone: 'info',
          title: words.domain.found(found.length, required.length),
          text: words.domain.copyThem,
        },
      ];
    }
    if (domain.status !== 'degraded') return [];
    const until = domain.failingSince
      ? new Date(Date.parse(domain.failingSince) + MAIL_DOMAIN_GRACE_HOURS * 60 * 60 * 1000)
      : null;
    return [
      {
        block: 'notice',
        tone: 'danger',
        title: words.domain.needsAttention,
        text:
          until && domains.canSend(domain.id)
            ? words.domain.keepsWorking(dateOf(until, call.locale))
            : words.domain.stopped,
      },
    ];
  }

  function addressList(call: SettingsCall, domain: MailDomain, readOnly: boolean): SettingsBlock {
    const words = wordsOf(call);
    const rows = mailboxes
      .hosted()
      .filter((row) => row.domainId === domain.id)
      .filter((row) => administration || row.ownerId === call.accountId);
    const disabled = domain.status === 'verified' ? undefined : words.domain.availableWhenReady;
    const create: SettingsAction = administration
      ? formAction(
          { id: 'create-mailbox', label: words.domain.createAddress, icon: 'plus', disabled },
          [
            { kind: 'account', id: 'owner', label: words.server.owner, value: [], required: true },
            ...addressFields(words, [domain], domain.name),
          ],
          { submit: words.address.create },
        )
      : {
          ...addressAction(words, domains.addressableBy(call.accountId), {
            selected: domain.name,
            disabled,
          }),
          label: words.domain.createAddress,
        };
    return {
      block: 'list',
      id: 'addresses',
      title: words.domain.addresses,
      items: rows.slice(0, 100).map((row) => ({
        id: row.id,
        title: labelOf(row.address),
        ...(!administration && { to: { page: 'mailbox', of: row.id } }),
      })),
      empty: {
        title: words.domain.noAddresses,
        ...(domain.status !== 'verified' && { text: words.domain.canCreateWhenReady }),
      },
      ...(!readOnly && { actions: [create] }),
    };
  }

  const page: SettingsPageDefinition = {
    async page(call): Promise<SettingsPage> {
      const words = wordsOf(call);
      const row = reached(call);
      const readOnly = row.ownerId !== null && row.ownerId !== call.accountId;
      // While it is pending, asking for the page is asking how far it got.
      const domain =
        row.status === 'pending'
          ? await domains.check(row.id, null, CHECK_INTERVAL_MS)
          : domains.get(row.id);
      const named = settings.get().hostname !== null;
      const published = domain.records.filter((record) => !isServerRecord(record));
      const required = published.filter((record) => record.required);
      const optional = published.filter((record) => !record.required);
      const serverFails = domain.records.some(
        (record) => isServerRecord(record) && record.status === 'error',
      );
      const host = domain.dnsHost;
      const records: SettingsBlock[] = named
        ? [
            {
              block: 'views',
              id: 'names',
              views: [true, false].map((short) => ({
                label: short ? words.domain.shortNames : words.domain.fullNames,
                blocks: [recordsBlock(call, domain, required, short)],
              })),
            },
            {
              block: 'section',
              actions: [{ id: 'download-zone', label: words.domain.downloadZone, download: true }],
            },
            ...(optional.length > 0
              ? [
                  {
                    block: 'more' as const,
                    label: words.domain.optional,
                    blocks: [recordsBlock(call, domain, optional, true)],
                  },
                ]
              : []),
          ]
        : [];
      return {
        title: domain.name,
        ...(domain.status === 'pending' && { refreshAfter: 30 }),
        blocks: [
          ...(readOnly
            ? [{ block: 'notice' as const, tone: 'info' as const, title: words.domain.ownerOnly }]
            : []),
          ...standingNotice(call, domain, named),
          ...(serverFails
            ? [
                {
                  block: 'notice' as const,
                  tone: 'warning' as const,
                  title: words.domain.serverNotReady,
                },
              ]
            : []),
          {
            block: 'section',
            ...(host && {
              fields: [
                { kind: 'info', id: 'dns-host', label: words.domain.dnsHost, value: host.name },
              ],
            }),
            actions: [
              { id: 'check-domain', label: words.domain.checkNow },
              ...(host?.url
                ? [{ id: 'open-dns-host', label: words.domain.openDnsHost, to: { url: host.url } }]
                : []),
            ],
          },
          addressList(call, domain, readOnly),
          ...records,
          ...(readOnly ? [] : management(call, domain)),
        ],
      };
    },
    fields: {
      'address-policy'(call) {
        const row = managed(call);
        if (!administration || row.ownerId !== null) {
          throw new HTTPException(403, { message: wordsOf(call).domain.ownerOnly });
        }
        domains.update(row.id, { addressPolicy: call.value as MailAddressPolicy });
        settingsChanged(activity, call.accountId, 'address-policy');
      },
    },
  };

  function management(call: SettingsCall, domain: MailDomain): SettingsBlock[] {
    const words = wordsOf(call);
    return [
      ...(administration && domain.ownerId === null
        ? [
            {
              block: 'section' as const,
              title: words.domain.permissions,
              fields: [policyField(words, domain.addressPolicy)],
            },
          ]
        : []),
      {
        block: 'section',
        title: words.domain.signingKey,
        fields: [
          {
            kind: 'info',
            id: 'selector',
            label: words.domain.selector,
            value: domain.dkimSelector,
          },
        ],
        actions: [
          {
            id: 'rotate-key',
            label: words.domain.newKey,
            confirm: {
              title: words.domain.newKey,
              text: words.domain.newKeyText,
              label: words.domain.newKey,
            },
          },
        ],
      },
      {
        block: 'section',
        title: words.domain.remove,
        actions: [
          {
            id: 'delete-domain',
            label: words.domain.removeLabel,
            tone: 'danger',
            disabled: domain.mailboxes > 0 ? words.domain.stillUsed(domain.mailboxes) : undefined,
            confirm: {
              title: words.domain.removeTitle,
              text: words.domain.removeText,
              label: words.domain.removeLabel,
            },
          },
        ],
      },
    ];
  }

  const actions: NonNullable<SettingsDefinition['actions']> = {
    async 'add-domain'(call) {
      const words = wordsOf(call);
      if (!mayAdd()) {
        throw new HTTPException(403, { message: words.domain.notAllowed });
      }
      const parsed = HostnameSchema.safeParse(domainNameOf(textOf(call.input, 'name')));
      if (!parsed.success) throw refuse('name', words.domain.enterFull);
      const name = parsed.data;
      const ownerId = administration ? null : call.accountId;
      const claimed = domains
        .list()
        .some((other) => other.name === name && other.ownerId === ownerId);
      if (claimed || domains.findByName(name)) {
        throw refuse('name', words.domain.alreadyAdded);
      }
      if (!administration && owned(call.accountId).length >= MAIL_MAX_ACCOUNT_DOMAINS) {
        throw new HTTPException(409, { message: words.domain.limit(MAIL_MAX_ACCOUNT_DOMAINS) });
      }
      const policy = textOf(call.input, 'address-policy') as MailAddressPolicy | '';
      const domain = await domains.create(
        { name, platform: administration, ...(policy && { addressPolicy: policy }) },
        call.accountId,
      );
      return { goTo: { page: 'domain', of: domain.id } };
    },
    async 'check-domain'(call) {
      await domains.check(reached(call).id, call.accountId, CHECK_INTERVAL_MS);
      return { message: wordsOf(call).domain.checked };
    },
    async 'rotate-key'(call) {
      await domains.rotateKey(managed(call).id, call.accountId);
      settingsChanged(activity, call.accountId, 'signing-key');
      return { message: wordsOf(call).domain.keyCreated };
    },
    'delete-domain'(call) {
      const row = managed(call);
      domains.delete(row.id, call.accountId);
      return { message: wordsOf(call).domain.removed(row.name), goTo: { page: 'main' } };
    },
    'download-zone'(call) {
      const domain = domains.get(reached(call).id);
      return new Response(zoneFile(domain, domain.records), {
        headers: {
          'content-type': 'text/dns',
          'content-disposition': `attachment; filename="${domain.name}.zone"`,
        },
      });
    },
  };

  return { page, actions, addAction, mayAdd };
}
