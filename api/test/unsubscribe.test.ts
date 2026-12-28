import type { ProviderEntity } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  type MailUnsubscribeResult,
} from '@ismou-workspace/mail-contracts';
import { PublicWebError } from '@ismou-workspace/server-kit';
import { describe, expect, it } from 'vitest';
import type { MailAppOptions } from '../src/mail.app';
import {
  ADA,
  createMailTest,
  DOMAIN,
  json,
  providedEntity,
  providedOperation,
} from './support/mail-test-app';

/** An email from a list in Ada's inbox, with these headers. */
async function fromList(
  headers: string[],
  overrides: Partial<MailAppOptions> = {},
  dkim: 'pass' | 'fail' = 'pass',
) {
  const posted: { url: string; body: string }[] = [];
  const test = await createMailTest({
    fetchPublic: async (url, options) => {
      posted.push({ url, body: String(options.body) });
      return { url: new URL(url), contentType: 'text/plain', body: Buffer.from('ok') };
    },
    ...overrides,
  });
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const [id = ''] = await test.services.delivery.deliver({
    raw: Buffer.from(
      [
        'From: News <news@shop.test>',
        `To: ada@${DOMAIN}`,
        'Subject: Offers',
        ...headers,
        '',
        'Buy.',
        '',
      ].join('\r\n'),
    ),
    mailboxes: [ada],
    authentication: { spf: 'pass', dkim, dmarc: 'pass' },
  });
  const operation = (email: string, name: string) =>
    test.provider('POST', providedOperation(EMAIL_TYPE_ID, email, name), {
      ownerId: ADA,
      permission: `${EMAIL_TYPE_ID}:send`,
      body: {},
    });
  const read = async (email = id) =>
    (
      await json<ProviderEntity>(
        test.provider('GET', providedEntity(EMAIL_TYPE_ID, email), { ownerId: ADA }),
      )
    ).data as Email;
  return { test, id, posted, operation, read };
}

const ONE_CLICK = [
  'List-Unsubscribe: <https://shop.test/off?u=1>',
  'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
];

describe('unsubscribing', () => {
  it('asks the list with one request, and remembers it', async () => {
    const { id, operation, posted, read, test } = await fromList(ONE_CLICK);
    expect((await read()).unsubscribe?.kind).toBe('one-click');
    const result = await json<MailUnsubscribeResult>(operation(id, EMAIL_OPERATIONS.unsubscribe));
    expect(result).toEqual({ state: 'requested' });
    expect(posted).toEqual([
      { url: 'https://shop.test/off?u=1', body: 'List-Unsubscribe=One-Click' },
    ]);
    expect((await read()).unsubscribedAt).not.toBeNull();
    expect(test.activities.map(({ action }) => action)).toContain('mail:unsubscribed');
  });

  it('says so when the list does not take it', async () => {
    const { id, operation, read } = await fromList(ONE_CLICK, {
      fetchPublic: async () => {
        throw new PublicWebError('The site answered 500.', { answered: true });
      },
    });
    expect((await operation(id, EMAIL_OPERATIONS.unsubscribe)).status).toBe(502);
    expect((await read()).unsubscribedAt).toBeNull();
  });

  it('writes the email a list asks for, held, and forgets it if taken back', async () => {
    const { id, operation, read } = await fromList([
      'List-Unsubscribe: <mailto:off@shop.test?subject=Leave%20ada&body=a+b>',
    ]);
    const result = await json<MailUnsubscribeResult>(operation(id, EMAIL_OPERATIONS.unsubscribe));
    if (result.state !== 'sending') throw new Error('Not sending.');
    expect(await read(result.id)).toMatchObject({
      to: [{ address: 'off@shop.test' }],
      subject: 'Leave ada',
      sending: { state: 'held' },
    });
    expect((await read()).unsubscribedAt).not.toBeNull();
    await operation(result.id, EMAIL_OPERATIONS.cancelSend);
    expect((await read()).unsubscribedAt).toBeNull();
  });

  it('asks nothing by itself for a list whose signature fails', async () => {
    const { id, operation, posted, read } = await fromList(ONE_CLICK, {}, 'fail');
    expect((await read()).unsubscribe?.kind).toBe('web');
    expect((await operation(id, EMAIL_OPERATIONS.unsubscribe)).status).toBe(409);
    expect(posted).toEqual([]);
  });

  it('never posts to a private address', async () => {
    const { id, operation, read } = await fromList(
      [
        'List-Unsubscribe: <https://127.0.0.1/off>',
        'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
      ],
      // The real fetch, which is what refuses.
      { fetchPublic: undefined },
    );
    const answer = await operation(id, EMAIL_OPERATIONS.unsubscribe);
    expect(answer.status).toBe(502);
    expect(await answer.text()).toContain('Not a public address.');
    expect((await read()).unsubscribedAt).toBeNull();
  });

  it('leaves to the person what only its website does', async () => {
    const { id, operation } = await fromList(['List-Unsubscribe: <https://shop.test/off>']);
    expect((await operation(id, EMAIL_OPERATIONS.unsubscribe)).status).toBe(409);
  });
});
