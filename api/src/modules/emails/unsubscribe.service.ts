import type { CoreActivityClient } from '@ismou-workspace/app-server';
import type { MailUnsubscribeResult } from '@ismou-workspace/mail-contracts';
import { fetchFromPublicWeb, PublicWebError } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { Backends } from '../providers/backends';
import type { EmailView } from '../providers/mail-backend';
import { draftOfWords } from './plain-text';
import type { SendingService } from './sending.service';
import type { Unsubscriptions } from './unsubscriptions';

/** The most read of what a list answers: only that it answered matters. */
const ANSWER_MAX_BYTES = 1024 * 1024;

export interface UnsubscribeServiceOptions {
  mailboxes: MailboxService;
  backends: Backends;
  sending: SendingService;
  unsubscriptions: Unsubscriptions;
  activity?: CoreActivityClient;
  changes?: MailChanges;
  post?: typeof fetchFromPublicWeb;
  now?: () => Date;
}

const decoded = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** What a `mailto:` asks to be written (RFC 6068: a `+` stays a `+`). */
function mailtoOf(url: string) {
  const [to = '', query = ''] = url.slice('mailto:'.length).split('?');
  const params = new Map(
    query.split('&').map((pair) => {
      const [name = '', ...value] = pair.split('=');
      return [name.toLowerCase(), decoded(value.join('='))];
    }),
  );
  return {
    to: decoded(to)
      .split(',')
      .map((address) => address.trim())
      .filter((address) => /^[^\s@<>]+@[^\s@<>]+$/.test(address)),
    subject: params.get('subject') ?? 'unsubscribe',
    text: params.get('body') ?? '',
  };
}

/** Leaving the list an email came from: by one request, or by an email held like any other. */
export function createUnsubscribeService({
  mailboxes,
  backends,
  sending,
  unsubscriptions,
  activity,
  changes,
  post = fetchFromPublicWeb,
  now = () => new Date(),
}: UnsubscribeServiceOptions) {
  async function request(url: string) {
    try {
      await post(url, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
        accept: '*/*',
        maxBytes: ANSWER_MAX_BYTES,
        maxRedirects: 0,
        client: 'IsmouMail unsubscribe',
      });
    } catch (error) {
      if (!(error instanceof PublicWebError)) throw error;
      throw new HTTPException(502, { message: `The list did not take it: ${error.message}` });
    }
  }

  async function write(mailbox: MailboxRow, email: EmailView, url: string, actorId: string) {
    const { to, subject, text } = mailtoOf(url);
    if (to.length === 0)
      throw new HTTPException(409, { message: 'Only you can unsubscribe from this list.' });
    const own = mailboxes.sendingAddresses(mailbox);
    const from = email.data.to
      .map(({ address }) => address.toLowerCase())
      .find((address) => own.includes(address));
    const draft = await sending.saveDraft(
      mailbox,
      draftOfWords(
        { from: from ?? mailbox.address, to, cc: [], bcc: [], subject, text, replyTo: null },
        mailbox.address,
      ),
      [],
    );
    try {
      return sending.send(mailbox, draft.id, actorId, null);
    } catch (error) {
      await backends.of(mailbox).deleteForever(draft.id);
      throw error;
    }
  }

  return {
    async unsubscribe(
      mailbox: MailboxRow,
      id: string,
      actorId: string,
    ): Promise<MailUnsubscribeResult> {
      const email = await backends.of(mailbox).read(id);
      if (!email) throw new HTTPException(404, { message: 'No such email.' });
      const { unsubscribe: how, from } = email.data;
      if (!how || !from)
        throw new HTTPException(400, { message: 'This email offers no way to unsubscribe.' });
      if (how.kind === 'web') {
        throw new HTTPException(409, {
          message: 'Only you can unsubscribe, on the list’s website.',
        });
      }
      let result: MailUnsubscribeResult = { state: 'requested' };
      let waiting: string | null = null;
      if (how.kind === 'one-click') await request(how.url);
      else {
        const sent = await write(mailbox, email, how.url, actorId);
        waiting = sent.id;
        result = { state: 'sending', id: sent.id, at: sent.at };
      }
      unsubscriptions.add(mailbox.id, from.address, now(), waiting);
      changes?.emails(mailbox, 'updated', id);
      void activity?.record({
        level: 'info',
        action: 'mail:unsubscribed',
        accountId: actorId,
        details: { mailboxId: mailbox.id, sender: from.address },
      });
      return result;
    },
  };
}

export type UnsubscribeService = ReturnType<typeof createUnsubscribeService>;
