import type { SettingsBlock, SettingsField, SettingsForm } from '@ismou-workspace/contracts';
import type { MailServerEndpoint, MailTlsMode } from '@ismou-workspace/mail-contracts/api';
import { MailServerEndpointSchema } from '@ismou-workspace/mail-contracts/api';
import type { Words } from '../../translations';
import type { LinkTest } from '../links/link.service';
import { labelOf, refuse, secretOf, textOf } from './common';

/*
 * A linked mailbox's two servers and sign-in, as the fields of a form: typed by hand, guessed,
 * or as the mailbox has them.
 */

export interface ServerValues {
  imap: MailServerEndpoint | null;
  smtp: MailServerEndpoint | null;
  username: string;
  /** A password is kept already: leaving the field empty keeps it. */
  kept: boolean;
}

const TLS_PORTS = { imap: 993, smtp: 465 };

function endpointFields(
  words: Words,
  side: 'imap' | 'smtp',
  endpoint: MailServerEndpoint | null,
): SettingsField[] {
  const security: MailTlsMode = endpoint?.security ?? 'tls';
  return [
    {
      kind: 'text',
      id: `${side}-host`,
      label: words.connect.host,
      format: 'host',
      value: endpoint?.host ?? '',
      required: true,
    },
    {
      kind: 'number',
      id: `${side}-port`,
      label: words.connect.port,
      value: endpoint?.port ?? TLS_PORTS[side],
      min: 1,
      max: 65_535,
      required: true,
    },
    {
      kind: 'choice',
      id: `${side}-security`,
      label: words.connect.security,
      value: security,
      options: [
        { value: 'tls', label: 'TLS' },
        { value: 'starttls', label: 'STARTTLS' },
        { value: 'none', label: words.connect.none },
      ],
    },
  ];
}

function signInFields(words: Words, { username, kept }: ServerValues): SettingsField[] {
  return [
    {
      kind: 'text',
      id: 'username',
      label: words.connect.username,
      hint: words.connect.usernameHint,
      value: username,
      required: true,
    },
    passwordField(words, kept),
  ];
}

export function passwordField(
  words: Words,
  kept: boolean,
): Extract<SettingsField, { kind: 'secret' }> {
  return {
    kind: 'secret',
    id: 'password',
    label: words.connect.password,
    set: kept,
    required: !kept,
    ...(kept && { hint: words.connect.keepPassword }),
  };
}

export function serverSections(words: Words, values: ServerValues): SettingsBlock[] {
  return [
    {
      block: 'section',
      title: words.connect.incoming,
      fields: endpointFields(words, 'imap', values.imap),
    },
    {
      block: 'section',
      title: words.connect.outgoing,
      fields: endpointFields(words, 'smtp', values.smtp),
    },
    { block: 'section', fields: signInFields(words, values) },
  ];
}

function tryAction(words: Words) {
  return { id: 'try-servers', label: words.connect.try };
}

/** What a try found, one notice per server. */
export function testNotices(words: Words, { imap, smtp }: LinkTest): SettingsBlock[] {
  return [
    imap.ok
      ? {
          block: 'notice',
          tone: 'success',
          title: words.connect.found(imap.messages),
        }
      : {
          block: 'notice',
          tone: 'danger',
          title: words.connect.incoming,
          text: labelOf(imap.message ?? ''),
        },
    smtp.ok
      ? { block: 'notice', tone: 'success', title: words.connect.readyToSend }
      : {
          block: 'notice',
          tone: 'danger',
          title: words.connect.outgoing,
          text: labelOf(smtp.message ?? ''),
        },
  ];
}

function endpointOf(
  words: Words,
  input: Record<string, unknown>,
  side: 'imap' | 'smtp',
): MailServerEndpoint {
  const parsed = MailServerEndpointSchema.safeParse({
    host: textOf(input, `${side}-host`),
    port: input[`${side}-port`],
    security: input[`${side}-security`],
  });
  if (!parsed.success) {
    const part = String(parsed.error.issues[0]?.path[0] ?? 'host');
    throw refuse(`${side}-${part}`, words.connect.enterServer);
  }
  return parsed.data;
}

/** The two servers and the sign-in as sent; `password` empty when the field was left so. */
export function serversOf(words: Words, input: Record<string, unknown>) {
  return {
    imap: endpointOf(words, input, 'imap'),
    smtp: endpointOf(words, input, 'smtp'),
    username: textOf(input, 'username'),
    password: secretOf(input, 'password'),
  };
}

/** The form of the servers, with what a try found above it. */
export function serverForm(
  words: Words,
  values: ServerValues,
  {
    submit,
    title,
    text,
    found,
    extra = [],
  }: {
    submit: string;
    title?: string;
    text?: string;
    found?: LinkTest;
    extra?: SettingsBlock[];
  },
): SettingsForm {
  return {
    title,
    text,
    blocks: [
      ...(found ? testNotices(words, found) : []),
      ...extra,
      ...serverSections(words, values),
    ],
    submit,
    actions: [tryAction(words)],
  };
}
