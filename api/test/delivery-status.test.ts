import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  type MailDelivery,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  json,
  PROVIDED_EMAILS,
  providedEntity,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

const START = new Date('2026-12-01T10:00:00Z');
const HOUR = 3600;
const after = (seconds: number) => new Date(START.getTime() + seconds * 1000);

/** A sent email to `addresses`, whose servers defer `busy@` and refuse `gone@`. */
async function sent(addresses: string[]) {
  const clock = { now: START };
  const test = await createMailTest({ now: () => clock.now });
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  test.dns.setMx('gmail.test', 'mx.gmail.test');
  test.dns.setA('mx.gmail.test', '198.51.100.5');
  let busy = true;
  test.answers.set('198.51.100.5', ({ envelope }) => {
    const refused = envelope.to.filter(
      (address) => address.startsWith('gone') || (busy && address.startsWith('busy')),
    );
    return {
      accepted: envelope.to.filter((address) => !refused.includes(address)),
      rejected: refused.map((address) => ({
        address,
        response: address.startsWith('gone') ? '550 5.1.1 No such user' : '451 4.7.1 Try later',
        permanent: address.startsWith('gone'),
      })),
    };
  });
  const draft = await writeDraft(test, ADA, ada.id, {
    from: `ada@${DOMAIN}`,
    to: addresses.map((address) => ({ address, name: null })),
    subject: 'Hello',
    html: '<p>Hi</p>',
  });
  const operation = (name: string) =>
    test.provider('POST', providedOperation(EMAIL_TYPE_ID, draft.id, name), {
      ownerId: ADA,
      permission: `${EMAIL_TYPE_ID}:send`,
      body: {},
    });
  await operation(EMAIL_OPERATIONS.send);
  clock.now = after(8);
  await test.services.sending.sendScheduled();
  await test.services.outbound.idle();

  const delivery = async () => {
    const entity = await json<ProviderEntity>(
      test.provider('GET', providedEntity(EMAIL_TYPE_ID, draft.id), { ownerId: ADA }),
    );
    return (entity.data as Email).delivery;
  };
  /** The queue's run, `seconds` after the start. */
  const attempt = async (seconds: number) => {
    clock.now = after(seconds);
    await test.services.outbound.kick();
  };
  return {
    test,
    ada,
    operation,
    delivery,
    attempt,
    answer: () => {
      busy = false;
    },
  };
}

describe('how delivering a sent email goes', () => {
  it('waits, is delayed after 4 hours, and fails after 5 days', async () => {
    const { delivery, attempt } = await sent(['busy@gmail.test']);
    expect(await delivery()).toMatchObject({
      state: 'waiting',
      recipients: [{ address: 'busy@gmail.test', state: 'waiting', error: expect.any(String) }],
      since: after(8).toISOString(),
      nextAttemptAt: expect.any(String),
      givesUpAt: after(8 + 5 * 24 * HOUR).toISOString(),
    });
    await attempt(5 * HOUR);
    expect((await delivery())?.state).toBe('delayed');
    await attempt(6 * 24 * HOUR);
    expect(await delivery()).toMatchObject({
      state: 'failed',
      recipients: [{ state: 'failed' }],
      nextAttemptAt: null,
      givesUpAt: null,
    });
  });

  it('keeps one refused recipient while another waits, and fails once none does', async () => {
    const { delivery, attempt, answer } = await sent(['gone@gmail.test', 'busy@gmail.test']);
    expect((await delivery())?.state).toBe('waiting');
    answer();
    await attempt(HOUR);
    expect(await delivery()).toMatchObject({
      state: 'failed',
      recipients: [{ address: 'gone@gmail.test', state: 'failed' }],
    });
  });

  it('says an unknown address of this server failed, alone or with others', async () => {
    const alone = await sent([`nobody@${DOMAIN}`]);
    expect(await alone.delivery()).toMatchObject({
      state: 'failed',
      recipients: [{ address: `nobody@${DOMAIN}`, state: 'failed' }],
    });
    const mixed = await sent([`nobody@${DOMAIN}`, 'busy@gmail.test']);
    expect(await mixed.delivery()).toMatchObject({
      state: 'waiting',
      recipients: expect.arrayContaining([
        expect.objectContaining({ address: `nobody@${DOMAIN}`, state: 'failed' }),
        expect.objectContaining({ address: 'busy@gmail.test', state: 'waiting' }),
      ]),
    });
  });

  it('is tried again when asked, until nothing is left', async () => {
    const { operation, delivery, answer, test, ada } = await sent(['busy@gmail.test']);
    answer();
    const retried = await operation(EMAIL_OPERATIONS.retryDelivery);
    expect(await json<MailDelivery | null>(retried)).toBeNull();
    expect(await delivery()).toBeNull();
    expect((await operation(EMAIL_OPERATIONS.retryDelivery)).status).toBe(409);
    const { entities } = await json<ProviderEntityList>(
      test.provider('GET', `${PROVIDED_EMAILS}?mailbox=${ada.id}&folder=sent`, { ownerId: ADA }),
    );
    expect(entities).toHaveLength(1);
  });
});
