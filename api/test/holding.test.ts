import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailDraftInput,
  type MailSendResult,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import { createDueTimer } from '../src/modules/jobs/due-timer';
import {
  ADA,
  createMailTest,
  DOMAIN,
  draftForm,
  GRACE,
  json,
  type MailTest,
  PROVIDED_EMAILS,
  providedEntity,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

const START = new Date('2026-12-01T10:00:00Z');
const after = (seconds: number) => new Date(START.getTime() + seconds * 1000);

async function setup() {
  const clock = { now: START };
  const test = await createMailTest({ now: () => clock.now });
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
  const content: MailDraftInput = {
    from: `ada@${DOMAIN}`,
    to: [{ address: `grace@${DOMAIN}`, name: null }],
    subject: 'Engines',
    html: '<p>Hello</p>',
  };
  const draft = await writeDraft(test, ADA, ada.id, content);
  return { test, clock, ada, grace, content, draft };
}

const operation = (test: MailTest, id: string, name: string, body: unknown = {}) =>
  test.provider('POST', providedOperation(EMAIL_TYPE_ID, id, name), {
    ownerId: ADA,
    permission: `${EMAIL_TYPE_ID}:send`,
    body,
  });

const send = (test: MailTest, id: string, body?: unknown) =>
  operation(test, id, EMAIL_OPERATIONS.send, body);

const read = async (test: MailTest, id: string) =>
  (
    await json<ProviderEntity>(
      test.provider('GET', providedEntity(EMAIL_TYPE_ID, id), { ownerId: ADA }),
    )
  ).data as Email;

const received = async (test: MailTest, mailboxId: string) =>
  (
    await json<ProviderEntityList>(
      test.provider('GET', `${PROVIDED_EMAILS}?mailbox=${mailboxId}&folder=inbox`, {
        ownerId: GRACE,
      }),
    )
  ).entities;

describe('holding a send', () => {
  it('holds for the actor’s undo time, then sends', async () => {
    const { test, clock, grace, draft } = await setup();
    test.services.preferences.change(ADA, {});
    const result = await json<MailSendResult>(send(test, draft.id));
    expect(result).toEqual({ id: draft.id, state: 'held', at: after(8).toISOString() });
    expect((await read(test, draft.id)).sending).toEqual({ state: 'held', at: result.at });
    clock.now = after(7);
    await test.services.sending.sendScheduled();
    expect(await received(test, grace.id)).toHaveLength(0);
    clock.now = after(8);
    await test.services.sending.sendScheduled();
    expect(await received(test, grace.id)).toHaveLength(1);
    expect(await read(test, draft.id)).toMatchObject({ draft: false, sending: null });
    // Only the one it reaches is told: what an account sends itself says nothing.
    await test.core.changes();
    expect(test.core.state.notifications).toMatchObject([
      { accountId: GRACE, messages: { fr: { body: 'Engines' } } },
    ]);
  });

  it('is taken back, until it has gone', async () => {
    const { test, clock, grace, draft } = await setup();
    await send(test, draft.id);
    expect((await operation(test, draft.id, EMAIL_OPERATIONS.cancelSend)).status).toBe(204);
    expect(await read(test, draft.id)).toMatchObject({ draft: true, sending: null });
    clock.now = after(60);
    await test.services.sending.sendScheduled();
    expect(await received(test, grace.id)).toHaveLength(0);

    await send(test, draft.id);
    clock.now = after(120);
    await test.services.sending.sendScheduled();
    const late = await operation(test, draft.id, EMAIL_OPERATIONS.cancelSend);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: { message: 'This email has already been sent.' } });
  });

  it('is stopped by editing the email', async () => {
    const { test, clock, grace, content, draft } = await setup();
    await send(test, draft.id);
    const edited = await test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, draft.id), {
      ownerId: ADA,
      body: draftForm({ ...content, subject: 'Looms' }),
    });
    expect(edited.status).toBe(200);
    expect((await read(test, draft.id)).sending).toBeNull();
    clock.now = after(60);
    await test.services.sending.sendScheduled();
    expect(await received(test, grace.id)).toHaveLength(0);
  });

  it('outlives a restart: it leaves as soon as the server is back', async () => {
    const { test, grace, draft } = await setup();
    await send(test, draft.id);
    const again = await createMailTest({
      database: test.database,
      store: test.store,
      now: () => after(600),
    });
    await again.services.sending.sendScheduled();
    expect(await received(test, grace.id)).toHaveLength(1);
  });

  it('answers at once what cannot be sent, and keeps the draft of a mailbox’s send', async () => {
    const { test, ada, content } = await setup();
    const form = draftForm({ ...content, to: [] });
    const response = await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, ada.id, MAILBOX_OPERATIONS.send),
      { ownerId: ADA, permission: `${MAILBOX_TYPE_ID}:send`, body: form },
    );
    expect(response.status).toBe(400);
    const { error } = await json<{ error: { message: string; draftId: string } }>(response);
    expect(error.message).toBe('The email has no recipient.');
    expect(await read(test, error.draftId)).toMatchObject({ draft: true, sending: null });
  });

  it('leaves the draft, saying why, when it fails as it leaves', async () => {
    const { test, clock, draft } = await setup();
    await send(test, draft.id);
    await test.configureServer({ dailyRecipientLimit: 0 });
    clock.now = after(8);
    await test.services.sending.sendScheduled();
    expect(await read(test, draft.id)).toMatchObject({
      draft: true,
      unread: true,
      sending: null,
      sendError: expect.stringContaining('recipients a day'),
    });
    await test.core.changes();
    expect(test.core.state.notifications).toMatchObject([
      {
        accountId: ADA,
        level: 'important',
        messages: { en: { title: 'This email wasn’t sent' } },
      },
    ]);
  });

  it('wakes for the soonest email', async () => {
    let due: Date | null = new Date(Date.now() + 20);
    const ran = Promise.withResolvers<void>();
    const timer = createDueTimer({
      next: () => due,
      run: async () => {
        due = null;
        ran.resolve();
      },
    });
    timer.start();
    await ran.promise;
    timer.stop();
    expect(due).toBeNull();
  });
});
