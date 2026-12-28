import type { SettingsDefinition, SettingsPageDefinition } from '@ismou-workspace/app-server';
import {
  fillPath,
  type SettingsBlock,
  type SettingsField,
  type SettingsPage,
} from '@ismou-workspace/contracts';
import { MAIL_PAGE_PATHS } from '@ismou-workspace/mail-contracts/api';
import { htmlOfText, textOfHtml } from '@ismou-workspace/mail-contracts/mime';
import { HTTPException } from 'hono/http-exception';
import type { Words } from '../../translations';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import { addressOf } from './address';
import {
  dateOf,
  dateTimeOf,
  formAction,
  ownedMailbox,
  settingsChanged,
  sizeOf,
  wordsOf,
} from './common';
import type { SettingsContext } from './context';
import { changeServersAction } from './link.actions';
import { passwordField } from './server-form';

/** A mailbox's page, and what is done with mailboxes. */
export function createMailboxSettings(context: SettingsContext, appId: string) {
  const { mailboxes, own, domains, activity, changes } = context;

  /** The domains the account may make an address on. */
  const addressable = (accountId: string) => domains.addressableBy(accountId);

  function failingNotice(words: Words, row: MailboxRow, locale: 'en' | 'fr'): SettingsBlock[] {
    if (row.source !== 'imap' || !row.linkError) return [];
    return [
      {
        block: 'notice',
        tone: 'danger',
        title: row.signInRefused ? words.mailbox.rejected : words.mailbox.notResponding,
        text: row.failingSince
          ? words.mailbox.noMailSince(dateOf(row.failingSince, locale))
          : words.mailbox.noMailYet,
        action: formAction(
          { id: 'update-password', label: words.mailbox.updatePassword },
          [passwordField(words, false)],
          { submit: words.mailbox.updatePassword },
        ),
      },
    ];
  }

  function sendingNotice(words: Words, row: MailboxRow, accountId: string): SettingsBlock[] {
    if (row.source !== 'hosted' || domains.canSend(row.domainId)) return [];
    const domain = row.domainId ? domains.find(row.domainId) : undefined;
    return [
      {
        block: 'notice',
        tone: 'warning',
        title: words.mailbox.cantSend,
        text: words.mailbox.domainFails,
        ...(domain?.ownerId === accountId && {
          action: {
            id: 'see-domain',
            label: words.mailbox.seeDomain,
            to: { page: 'domain', of: domain.id },
          },
        }),
      },
    ];
  }

  function writingSection(words: Words, row: MailboxRow): SettingsBlock {
    const rich = /<(img|a)\b/i.test(row.signature ?? '');
    return {
      block: 'section',
      title: words.mailbox.whenYouWrite,
      fields: [
        { kind: 'text', id: 'name', label: words.mailbox.displayName, value: row.name ?? '' },
        {
          kind: 'text',
          id: 'signature',
          label: words.mailbox.signature,
          hint: rich ? words.mailbox.signatureRich : words.mailbox.signatureHint,
          lines: 5,
          value: row.signature ? textOfHtml(row.signature, false) : '',
        },
      ],
    };
  }

  function readingSection(words: Words, row: MailboxRow, locale: 'en' | 'fr'): SettingsBlock[] {
    const fields: SettingsField[] = [];
    if (mailboxes.owned(row.ownerId).length > 1) {
      fields.push({
        kind: 'toggle',
        id: 'visible',
        label: words.mailbox.visible,
        hint: words.mailbox.visibleHint,
        value: mailboxes.isVisible(row.id, row.ownerId),
      });
    }
    const linked = row.source === 'imap';
    if (linked) {
      const failing = row.linkError !== null;
      const at = failing ? row.triedAt : row.checkedAt;
      fields.push({
        kind: 'info',
        id: 'checked',
        label: words.mailbox.newMail,
        value: at
          ? (failing ? words.mailbox.lastTried : words.mailbox.lastChecked)(dateTimeOf(at, locale))
          : words.mailbox.neverChecked,
      });
    }
    if (fields.length === 0) return [];
    return [
      {
        block: 'section',
        title: words.mailbox.whenYouRead,
        fields,
        ...(linked && { actions: [{ id: 'check', label: words.mailbox.checkNow }] }),
      },
    ];
  }

  function storageBlock(words: Words, row: MailboxRow, locale: 'en' | 'fr'): SettingsBlock[] {
    if (row.source !== 'hosted') return [];
    const used = sizeOf(row.usedBytes, locale);
    if (!row.quotaBytes) {
      return [
        {
          block: 'section',
          fields: [{ kind: 'info', id: 'storage', label: words.mailbox.storage, value: used }],
        },
      ];
    }
    return [
      {
        block: 'meter',
        label: words.mailbox.storage,
        value: row.usedBytes,
        max: row.quotaBytes,
        text: words.mailbox.usedOf(used, sizeOf(row.quotaBytes, locale)),
      },
    ];
  }

  function accessSection(words: Words, row: MailboxRow): SettingsBlock {
    const path = fillPath(MAIL_PAGE_PATHS.mailbox, {
      providerId: appId,
      ownerId: row.ownerId,
      mailboxId: row.id,
    });
    return {
      block: 'section',
      fields: [
        {
          kind: 'info',
          id: 'access',
          label: words.mailbox.access,
          value: words.mailbox.accessText,
        },
      ],
      actions: [
        { id: 'manage-access', label: words.mailbox.access, to: { path: `${path}/access` } },
      ],
    };
  }

  function removeSection(words: Words, row: MailboxRow): SettingsBlock {
    const title = words.mailbox.remove;
    if (row.source === 'imap') {
      return {
        block: 'section',
        title,
        actions: [
          {
            id: 'disconnect-mailbox',
            label: words.mailbox.disconnect,
            tone: 'danger',
            confirm: {
              title: words.mailbox.disconnectTitle(row.address),
              text: words.mailbox.disconnectHint,
              label: words.mailbox.disconnectLabel,
            },
          },
        ],
      };
    }
    if (!own.mayDelete(row)) {
      return {
        block: 'section',
        title,
        fields: [
          {
            kind: 'info',
            id: 'delete',
            label: words.mailbox.delete,
            value: words.mailbox.onlyAdministrator,
          },
        ],
      };
    }
    return {
      block: 'section',
      title,
      note: words.mailbox.deleteHint,
      actions: [
        {
          id: 'delete-mailbox',
          label: words.mailbox.delete,
          tone: 'danger',
          password: true,
          confirm: {
            title: words.mailbox.deleteTitle(row.address),
            text: words.mailbox.deleteText,
            label: words.mailbox.deleteLabel,
          },
        },
      ],
    };
  }

  const page: SettingsPageDefinition = {
    page(call): SettingsPage {
      const words = wordsOf(call);
      const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
      return {
        title: row.address,
        blocks: [
          ...failingNotice(words, row, call.locale),
          ...sendingNotice(words, row, call.accountId),
          writingSection(words, row),
          ...readingSection(words, row, call.locale),
          ...storageBlock(words, row, call.locale),
          accessSection(words, row),
          ...(row.source === 'imap'
            ? [
                {
                  block: 'section' as const,
                  title: words.mailbox.server,
                  fields: (['imap', 'smtp'] as const).map((side) => ({
                    kind: 'info' as const,
                    id: side,
                    label: side === 'imap' ? words.mailbox.incoming : words.mailbox.outgoing,
                    value: row[side] ? `${row[side].host}:${row[side].port}` : '',
                  })),
                  actions: [changeServersAction(words, row)],
                },
              ]
            : []),
          removeSection(words, row),
        ],
      };
    },
    fields: {
      name(call) {
        const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
        mailboxes.update(row.id, { name: String(call.value).trim() || null });
        settingsChanged(activity, call.accountId, 'name');
      },
      signature(call) {
        const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
        mailboxes.update(row.id, { signature: htmlOfText(String(call.value)) || null });
        settingsChanged(activity, call.accountId, 'signature');
      },
      visible(call) {
        const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
        mailboxes.setVisible(row.id, call.accountId, call.value === true);
        changes.mailbox(row);
        settingsChanged(activity, call.accountId, 'visible');
      },
    },
  };

  const actions: NonNullable<SettingsDefinition['actions']> = {
    'create-address'(call) {
      const words = wordsOf(call);
      const fields = addressOf(words, mailboxes, addressable(call.accountId), call.input);
      const row = own.create(call.accountId, fields, call.accountId);
      return { message: words.address.ready(row.address), goTo: { page: 'mailbox', of: row.id } };
    },
    'delete-mailbox': {
      password: true,
      async run(call) {
        const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
        await own.delete(row, call.accountId);
        return { message: wordsOf(call).mailbox.deleted, goTo: { page: 'main' } };
      },
    },
    async 'disconnect-mailbox'(call) {
      const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
      if (row.source !== 'imap') {
        throw new HTTPException(409, { message: wordsOf(call).mailbox.onlyAdministrator });
      }
      await own.remove(row, call.accountId);
      return { message: wordsOf(call).mailbox.removed, goTo: { page: 'main' } };
    },
  };

  return { page, actions };
}
