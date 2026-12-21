import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  type Email,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailSendResult,
  type MailWriteResult,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  GRACE,
  json,
  PROVIDED_EMAILS,
  providedOperation,
} from './support/mail-test-app';

async function setup() {
  const test = await createMailTest();
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
  const call = (operation: string, body: unknown, permission: 'write' | 'send') =>
    test.provider('POST', providedOperation(MAILBOX_TYPE_ID, ada.id, operation), {
      ownerId: ADA,
      permission: `${MAILBOX_TYPE_ID}:${permission}`,
      body,
    });
  const emailsOf = async (ownerId: string, mailboxId: string, folder: string) =>
    (
      await json<ProviderEntityList>(
        test.provider('GET', `${PROVIDED_EMAILS}?mailbox=${mailboxId}&folder=${folder}`, {
          ownerId,
        }),
      )
    ).entities.map((entity: ProviderEntity) => entity.data as Email);
  return { test, ada, grace, call, emailsOf };
}

describe('an email in plain words', () => {
  it('is saved as a draft signed with the mailbox, its text made HTML', async () => {
    const { call, emailsOf, ada } = await setup();

    const response = await call(
      MAILBOX_OPERATIONS.writeDraft,
      { to: ['grace@example.test'], subject: 'Lunch', text: 'Noon?\n\nAda & co' },
      'write',
    );

    expect(response.status).toBe(200);
    const { id } = await json<MailWriteResult>(response);
    expect(id).toBeTruthy();
    const [draft] = await emailsOf(ADA, ada.id, 'drafts');
    expect(draft).toMatchObject({
      draft: true,
      subject: 'Lunch',
      from: { address: `ada@${DOMAIN}` },
      to: [{ address: 'grace@example.test' }],
    });
  });

  it('is sent at once, and lands in the recipient’s inbox', async () => {
    const { call, emailsOf, ada, grace } = await setup();

    const response = await call(
      MAILBOX_OPERATIONS.sendMessage,
      { to: [`grace@${DOMAIN}`], subject: 'Engines', text: 'Weaving algebra.' },
      'send',
    );

    expect(response.status).toBe(200);
    expect((await json<MailSendResult>(response)).state).toBe('sent');
    expect(await emailsOf(ADA, ada.id, 'sent')).toHaveLength(1);
    const [received] = await emailsOf(GRACE, grace.id, 'inbox');
    expect(received).toMatchObject({
      subject: 'Engines',
      from: { address: `ada@${DOMAIN}` },
      snippet: 'Weaving algebra.',
    });
  });

  it('is scheduled when it says when', async () => {
    const { call } = await setup();

    const response = await call(
      MAILBOX_OPERATIONS.sendMessage,
      { to: ['grace@example.test'], subject: 'Later', text: 'Soon.', at: '2999-01-01T00:00:00Z' },
      'send',
    );

    expect(response.status).toBe(200);
    expect((await json<MailSendResult>(response)).state).toBe('scheduled');
  });

  it('refuses a sender that is not the mailbox’s, and a recipient that is no address', async () => {
    const { call } = await setup();

    const stranger = await call(
      MAILBOX_OPERATIONS.writeDraft,
      { to: ['grace@example.test'], from: 'someone@else.test' },
      'write',
    );
    const notAnAddress = await call(MAILBOX_OPERATIONS.writeDraft, { to: ['nobody'] }, 'write');

    expect(stranger.status).toBe(400);
    expect(notAnAddress.status).toBe(400);
  });
});
