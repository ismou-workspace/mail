import type {
  SettingsCall,
  SettingsDefinition,
  SettingsListQuery,
  SettingsPageDefinition,
} from '@ismou-workspace/app-server';
import type {
  SettingsAction,
  SettingsBlock,
  SettingsListItem,
  SettingsListPage,
  SettingsOverview,
  SettingsPage,
} from '@ismou-workspace/contracts';
import { MAIL_TRASH_DAYS, MAIL_UNDO_SECONDS } from '@ismou-workspace/mail-contracts';
import {
  MAIL_LIVE_TOPICS,
  type MailPreferences,
  MailSenderRuleSchema,
} from '@ismou-workspace/mail-contracts/api';
import type { Words } from '../../translations';
import { addressAction } from './address';
import { labelOf, refuse, settingsChanged, textOf, wordsOf } from './common';
import type { SettingsContext } from './context';
import { createDomainSettings, domainState } from './domain.settings';
import { connectAction, createLinkActions } from './link.actions';
import { createMailboxSettings } from './mailbox.settings';

/** A list of the reader's senders: the preference it edits, its page and its words. */
const SENDER_LISTS = [
  { page: 'blocked', preference: 'blockedSenders', add: 'block-address', remove: 'unblock' },
  {
    page: 'images',
    preference: 'imageSenders',
    add: 'add-image-sender',
    remove: 'remove-image-sender',
  },
] as const;

type SenderList = (typeof SENDER_LISTS)[number];

const PAGE_SIZE = 100;

/** The account's settings of Mail. */
export function createAccountSettings(context: SettingsContext, appId: string): SettingsDefinition {
  const { mailboxes, domains, preferences, settings, activity, changes } = context;
  const mailbox = createMailboxSettings(context, appId);
  const domain = createDomainSettings(context, 'account');

  const ownDomains = (accountId: string) => domains.list({ id: accountId, administrator: false });

  function change(accountId: string, patch: Partial<MailPreferences>, field: string): void {
    preferences.set(accountId, patch);
    changes.topic(MAIL_LIVE_TOPICS.preferences, accountId);
    settingsChanged(activity, accountId, field);
  }

  function mailboxList(call: SettingsCall): SettingsBlock {
    const words = wordsOf(call);
    const takers = domains.addressableBy(call.accountId);
    const actions: SettingsAction[] = [
      ...(takers.length > 0 ? [addressAction(words, takers)] : []),
      connectAction(words),
    ];
    return {
      block: 'list',
      id: 'mailboxes',
      title: words.account.mailboxes,
      items: mailboxes
        .owned(call.accountId)
        .slice(0, PAGE_SIZE)
        .map((row) => ({
          id: row.id,
          title: labelOf(row.address),
          description: row.imap?.host ?? words.account.onYourServer,
          media: { icon: 'envelope' },
          ...(row.linkError && {
            status: { tone: 'danger' as const, label: words.account.notResponding },
          }),
          to: { page: 'mailbox', of: row.id },
        })),
      empty: { title: words.account.noMailbox },
      actions,
    };
  }

  function domainList(call: SettingsCall): SettingsBlock[] {
    const words = wordsOf(call);
    const own = ownDomains(call.accountId);
    const addable = domain.mayAdd();
    if (!addable && own.length === 0) return [];
    const named = settings.get().hostname !== null;
    return [
      {
        block: 'list',
        id: 'domains',
        title: words.account.domains,
        items: own.map((entry) => ({
          id: entry.id,
          title: labelOf(entry.name),
          media: { icon: 'globe' },
          status: domainState(words, entry, named),
          to: { page: 'domain', of: entry.id },
        })),
        empty: { title: words.account.noDomain },
        ...(addable && { actions: [domain.addAction(words, call.accountId)] }),
      },
    ];
  }

  const sendersCount = (words: Words, rules: readonly string[]) =>
    rules.length > 0 ? words.account.senders(rules.length) : words.account.noOne;

  function writingAndReading(call: SettingsCall): SettingsBlock[] {
    const words = wordsOf(call);
    const current = preferences.get(call.accountId);
    const trashLabels = { 30: words.account.after30, 7: words.account.after7 };
    return [
      {
        block: 'section',
        title: words.account.writing,
        fields: [
          {
            kind: 'choice',
            id: 'undo-seconds',
            label: words.account.undoSend,
            value: String(current.undoSeconds),
            options: MAIL_UNDO_SECONDS.map((seconds) => ({
              value: String(seconds),
              label: words.account.seconds(seconds),
            })),
          },
          {
            kind: 'toggle',
            id: 'sign-replies',
            label: words.account.signReplies,
            hint: words.account.signRepliesHint,
            value: current.signReplies,
          },
        ],
      },
      {
        block: 'section',
        title: words.account.reading,
        fields: [
          {
            kind: 'toggle',
            id: 'hide-images',
            label: words.account.hideImages,
            hint: words.account.hideImagesHint,
            value: current.remoteImages === 'ask',
          },
          {
            kind: 'choice',
            id: 'trash-days',
            label: words.account.emptyTrash,
            value: current.trashDays === null ? 'never' : String(current.trashDays),
            options: [
              ...MAIL_TRASH_DAYS.map((days) => ({
                value: String(days),
                label: trashLabels[days],
              })),
              { value: 'never', label: words.account.never },
            ],
          },
        ],
        // A section holds only fields: what opens a page is a list beside them.
        blocks: [
          {
            block: 'list',
            id: 'senders',
            items: [
              {
                id: 'images',
                title: words.account.imagesFrom,
                description: sendersCount(words, current.imageSenders),
                to: { page: 'images' },
              },
              {
                id: 'blocked',
                title: words.account.blockedSenders,
                description: sendersCount(words, current.blockedSenders),
                to: { page: 'blocked' },
              },
            ],
          },
        ],
      },
    ];
  }

  const main: SettingsPageDefinition = {
    page: (call): SettingsPage => ({
      title: wordsOf(call).mail,
      blocks: [mailboxList(call), ...domainList(call), ...writingAndReading(call)],
    }),
    fields: {
      'undo-seconds'(call) {
        const undoSeconds = Number(call.value) as MailPreferences['undoSeconds'];
        change(call.accountId, { undoSeconds }, 'undo-seconds');
      },
      'sign-replies'(call) {
        change(call.accountId, { signReplies: call.value === true }, 'sign-replies');
      },
      'hide-images'(call) {
        const remoteImages = call.value === true ? 'ask' : 'always';
        change(call.accountId, { remoteImages }, 'hide-images');
      },
      'trash-days'(call) {
        const trashDays =
          call.value === 'never' ? null : (Number(call.value) as MailPreferences['trashDays']);
        change(call.accountId, { trashDays }, 'trash-days');
      },
    },
  };

  const wordsOfList = (words: Words, list: SenderList) =>
    list.page === 'blocked'
      ? {
          title: words.account.blockedSenders,
          note: words.rules.blockedText,
          add: words.rules.block,
          remove: words.rules.unblock,
          empty: words.rules.noBlocked,
        }
      : {
          title: words.account.imagesFrom,
          note: words.rules.imagesText,
          add: words.rules.add,
          remove: words.rules.remove,
          empty: words.rules.noSenders,
        };

  function senders(call: SettingsCall & SettingsListQuery, list: SenderList): SettingsListPage {
    const words = wordsOf(call);
    const texts = wordsOfList(words, list);
    const query = call.query?.trim().toLowerCase() ?? '';
    const rules = preferences
      .get(call.accountId)
      [list.preference].filter((rule) => rule.includes(query));
    const from = Number(call.cursor ?? 0);
    return {
      items: rules.slice(from, from + PAGE_SIZE).map(
        (rule): SettingsListItem => ({
          id: rule,
          title: labelOf(rule),
          ...(rule.startsWith('@') && { description: words.rules.entireDomain }),
          actions: [{ id: list.remove, label: texts.remove }],
        }),
      ),
      ...(rules.length > from + PAGE_SIZE && { cursor: String(from + PAGE_SIZE) }),
    };
  }

  const senderPage = (list: SenderList): SettingsPageDefinition => ({
    page(call): SettingsPage {
      const words = wordsOf(call);
      const texts = wordsOfList(words, list);
      return {
        title: texts.title,
        description: texts.note,
        blocks: [
          {
            block: 'list',
            id: 'rules',
            search: true,
            ...senders(call, list),
            empty: { title: texts.empty },
            actions: [
              {
                id: list.add,
                label: texts.add,
                icon: 'plus',
                form: {
                  blocks: [
                    {
                      block: 'section',
                      fields: [
                        {
                          kind: 'text',
                          id: 'rule',
                          label: words.rules.field,
                          hint: words.rules.hint,
                          value: '',
                          required: true,
                        },
                      ],
                    },
                  ],
                  submit: texts.add,
                },
              },
            ],
          },
        ],
      };
    },
    lists: { rules: (call) => senders(call, list) },
  });

  /** Adding and removing a sender of a list, each taken back by the other. */
  const senderActions = (list: SenderList): NonNullable<SettingsDefinition['actions']> => ({
    [list.add](call) {
      const words = wordsOf(call);
      const rule = MailSenderRuleSchema.safeParse(textOf(call.input, 'rule'));
      if (!rule.success) throw refuse('rule', words.rules.invalid);
      const rules = preferences.get(call.accountId)[list.preference];
      if (rules.length >= 1000 && !rules.includes(rule.data)) {
        throw refuse('rule', words.rules.tooMany);
      }
      preferences.change(call.accountId, { [list.preference]: { add: rule.data } });
      changes.topic(MAIL_LIVE_TOPICS.preferences, call.accountId);
      settingsChanged(activity, call.accountId, list.page);
      return {
        message: words.saved,
        undo: { action: list.remove, call: { input: { rule: rule.data } } },
      };
    },
    [list.remove](call) {
      const words = wordsOf(call);
      const rule = call.item ?? textOf(call.input, 'rule');
      preferences.change(call.accountId, { [list.preference]: { remove: rule } });
      changes.topic(MAIL_LIVE_TOPICS.preferences, call.accountId);
      settingsChanged(activity, call.accountId, list.page);
      return {
        message: list.page === 'blocked' ? words.rules.unblocked(rule) : words.rules.imagesHidden,
        undo: { action: list.add, call: { input: { rule } } },
      };
    },
  });

  function overview(call: SettingsCall): SettingsOverview {
    const words = wordsOf(call);
    const rows = mailboxes.owned(call.accountId);
    const own = ownDomains(call.accountId);
    const failing = rows.some((row) => row.linkError);
    const degraded = own.some((entry) => entry.status === 'degraded');
    const field = (page: string, id: string, label: string) => ({ label, page, field: id });
    return {
      summary: words.account.summary(rows.length, own.length),
      ...((failing || degraded) && {
        attention: {
          tone: 'warning',
          label: failing ? words.account.notResponding : words.account.toReview,
        },
      }),
      entries: [
        field('main', 'undo-seconds', words.account.undoSend),
        field('main', 'sign-replies', words.account.signReplies),
        field('main', 'hide-images', words.account.hideImages),
        field('main', 'trash-days', words.account.emptyTrash),
        { label: words.account.imagesFrom, page: 'images' },
        { label: words.account.blockedSenders, page: 'blocked' },
        { ...field('main', 'connect-mailbox', words.connect.add), keywords: ['source-add'] },
        ...rows.map((row) => ({
          label: labelOf(row.address),
          page: 'mailbox',
          of: row.id,
          ...(row.source === 'imap' && { keywords: ['source'] }),
        })),
        ...own.map((entry) => ({ label: labelOf(entry.name), page: 'domain', of: entry.id })),
      ].slice(0, 500),
    };
  }

  const [blocked, images] = SENDER_LISTS;
  return {
    overview,
    pages: {
      main,
      blocked: senderPage(blocked),
      images: senderPage(images),
      mailbox: mailbox.page,
      domain: domain.page,
    },
    actions: {
      ...mailbox.actions,
      ...domain.actions,
      ...createLinkActions(context),
      ...senderActions(blocked),
      ...senderActions(images),
    },
  };
}
