import type { SettingsActionContext, SettingsDefinition } from '@ismou-workspace/app-server';
import type { SettingsAction, SettingsBlock, SettingsResult } from '@ismou-workspace/contracts';
import { HTTPException } from 'hono/http-exception';
import type { Words } from '../../translations';
import { LinkRefused } from '../links/link.service';
import { discoverServers, type LinkDiscovery } from '../links/link-discovery';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import {
  labelOf,
  ownedMailbox,
  refuse,
  secretOf,
  settingsChanged,
  textOf,
  wordsOf,
} from './common';
import type { SettingsContext } from './context';
import { passwordField, type ServerValues, serverForm, serversOf } from './server-form';

/*
 * Linking a mailbox and changing its servers. Nothing is kept between two steps but what the
 * form carries. A form answered by an action is submitted to the action that opened it.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const APP_PASSWORDS_URL = 'https://myaccount.google.com/apppasswords';
const EMPTY: ServerValues = { imap: null, smtp: null, username: '', kept: false };

const addressField = (words: Words, value: string) => ({
  kind: 'text' as const,
  id: 'address',
  label: words.connect.address,
  format: 'email' as const,
  value,
  required: true,
});

/** The first step: the address and password. */
function firstStep(words: Words, address = '', above: SettingsBlock[] = []): SettingsBlock[] {
  return [
    ...above,
    {
      block: 'section',
      fields: [
        addressField(words, address),
        { ...passwordField(words, false), hint: words.connect.appPassword },
      ],
    },
  ];
}

export function connectAction(words: Words): SettingsAction {
  return {
    id: 'connect-mailbox',
    label: words.connect.add,
    icon: 'plugs-connected',
    form: {
      text: words.connect.addHint,
      blocks: firstStep(words),
      submit: words.connect.connect,
      actions: [{ id: 'manual', label: words.connect.manually }],
    },
  };
}

/** The second step sends the servers too. */
const byHand = (call: SettingsActionContext) => 'imap-host' in call.input;

const valuesOf = (row: MailboxRow): ServerValues => ({
  imap: row.imap,
  smtp: row.smtp,
  username: row.username ?? '',
  kept: true,
});

export function changeServersAction(words: Words, row: MailboxRow): SettingsAction {
  return {
    id: 'change-servers',
    label: words.mailbox.changeServers,
    form: serverForm(words, valuesOf(row), { submit: words.connect.connect }),
  };
}

export function createLinkActions({
  mailboxes,
  links,
  imapCheck,
  dns,
  webFetch,
  activity,
}: SettingsContext): NonNullable<SettingsDefinition['actions']> {
  /** The linked mailbox a call is about. */
  function linked(call: SettingsActionContext): MailboxRow {
    const row = ownedMailbox(mailboxes, call.accountId, call.of, call.locale);
    if (row.source !== 'imap') {
      throw new HTTPException(404, { message: wordsOf(call).gone.mailbox });
    }
    return row;
  }

  /** The address and password of the first step, checked. */
  function credentialsOf(call: SettingsActionContext) {
    const words = wordsOf(call);
    const address = textOf(call.input, 'address').toLowerCase();
    if (!EMAIL.test(address)) throw refuse('address', words.connect.enterAddress);
    if (mailboxes.owned(call.accountId).some((row) => row.address === address)) {
      throw refuse('address', words.connect.alreadyYours);
    }
    const password = secretOf(call.input, 'password');
    if (!password) throw refuse('password', words.connect.passwordNeeded);
    return { address, password };
  }

  const stepTwo = (
    words: Words,
    address: string,
    values: ServerValues,
    rest: Partial<Parameters<typeof serverForm>[2]> = {},
  ): SettingsResult => ({
    form: serverForm(words, values, {
      submit: words.connect.connect,
      extra: [{ block: 'section', fields: [addressField(words, address)] }],
      ...rest,
    }),
  });

  const connected = (words: Words, row: MailboxRow): SettingsResult => ({
    message: words.connect.connected,
    goTo: { page: 'mailbox', of: row.id },
  });

  function gmailStep(words: Words, address: string): SettingsResult {
    return {
      form: {
        blocks: firstStep(words, address, [
          {
            block: 'notice',
            tone: 'warning',
            title: words.connect.gmailTitle,
            text: words.connect.gmailText,
            action: {
              id: 'open-google',
              label: words.connect.openGoogle,
              to: { url: APP_PASSWORDS_URL },
            },
          },
        ]),
        submit: words.connect.connect,
        actions: [{ id: 'manual', label: words.connect.manually }],
      },
    };
  }

  function closedStep(words: Words, address: string, provider: string): SettingsResult {
    return {
      form: {
        blocks: firstStep(words, address, [
          {
            block: 'notice',
            tone: 'warning',
            title: words.connect.closed,
            text: words.connect.ownSignIn(provider),
          },
        ]),
        submit: words.connect.connect,
      },
    };
  }

  /** Signs in where the address's servers were found; else asks for them. */
  async function connectFound(
    call: SettingsActionContext,
    { address, password }: { address: string; password: string },
    found: LinkDiscovery,
  ): Promise<SettingsResult> {
    const words = wordsOf(call);
    const values = { ...found, username: found.username ?? address, kept: false };
    if (found.imap && found.smtp) {
      try {
        const row = await links.link(call.accountId, {
          address,
          name: null,
          imap: found.imap,
          smtp: found.smtp,
          username: values.username,
          password,
        });
        return connected(words, row);
      } catch (error) {
        if (!(error instanceof LinkRefused)) throw error;
      }
    }
    if (found.advice === 'gmail') return gmailStep(words, address);
    return stepTwo(words, address, values, {
      title: words.connect.serversFound,
      text: words.connect.checkThem,
    });
  }

  async function connectByHand(call: SettingsActionContext): Promise<SettingsResult> {
    const words = wordsOf(call);
    const { address } = credentialsOf(call);
    const servers = serversOf(words, call.input);
    try {
      const row = await links.link(call.accountId, { ...servers, address, name: null });
      return connected(words, row);
    } catch (error) {
      if (!(error instanceof LinkRefused)) throw error;
      return stepTwo(words, address, { ...servers, kept: false }, { found: error.result });
    }
  }

  return {
    'connect-mailbox': {
      step: (call) => (byHand(call) ? stepTwo(wordsOf(call), '', EMPTY).form : undefined),
      async run(call) {
        if (byHand(call)) return connectByHand(call);
        const credentials = credentialsOf(call);
        const found = await discoverServers(credentials.address, { dns, fetch: webFetch });
        if (found.oauthOnly) {
          return closedStep(wordsOf(call), credentials.address, found.oauthOnly);
        }
        return connectFound(call, credentials, found);
      },
    },

    manual(call) {
      const address = textOf(call.input, 'address');
      return stepTwo(wordsOf(call), address, { ...EMPTY, username: address });
    },

    async 'try-servers'(call) {
      const words = wordsOf(call);
      const servers = serversOf(words, call.input);
      const row = call.of ? linked(call) : undefined;
      const password = servers.password || (row && mailboxes.passwordOf(row));
      if (!password) throw refuse('password', words.connect.passwordNeeded);
      const address = row?.address ?? textOf(call.input, 'address').toLowerCase();
      const found = await links.test({ ...servers, address, name: null, password });
      const values = { ...servers, kept: row !== undefined };
      return row
        ? { form: serverForm(words, values, { submit: words.connect.connect, found }) }
        : stepTwo(words, address, values, { found });
    },

    async 'change-servers'(call) {
      const words = wordsOf(call);
      const row = linked(call);
      const { password, ...servers } = serversOf(words, call.input);
      try {
        await links.relink(row, {
          ...servers,
          address: row.address,
          name: row.name,
          ...(password && { password }),
        });
      } catch (error) {
        if (!(error instanceof LinkRefused)) throw error;
        const values = { ...servers, kept: true };
        return {
          form: serverForm(words, values, { submit: words.connect.connect, found: error.result }),
        };
      }
      settingsChanged(activity, call.accountId, 'servers');
      return { message: words.saved };
    },

    async 'update-password'(call) {
      const words = wordsOf(call);
      const row = linked(call);
      const password = secretOf(call.input, 'password');
      if (!password) throw refuse('password', words.connect.passwordNeeded);
      if (!row.imap || !row.smtp || !row.username) {
        throw new HTTPException(404, { message: words.gone.mailbox });
      }
      try {
        await links.relink(row, {
          address: row.address,
          name: row.name,
          imap: row.imap,
          smtp: row.smtp,
          username: row.username,
          password,
        });
      } catch (error) {
        if (!(error instanceof LinkRefused)) throw error;
        throw refuse('password', labelOf(error.message));
      }
      settingsChanged(activity, call.accountId, 'password');
      return { message: words.mailbox.working };
    },

    async check(call) {
      const words = wordsOf(call);
      const result = await imapCheck.check(linked(call));
      if (result.state === 'error') {
        const refused = mailboxes.require(call.of as string).signInRefused;
        return {
          message: labelOf(refused ? words.mailbox.stillRejected : (result.message ?? '')),
        };
      }
      return {
        message:
          result.newEmails > 0
            ? words.mailbox.newEmails(result.newEmails)
            : words.mailbox.noNewEmail,
      };
    },
  };
}
