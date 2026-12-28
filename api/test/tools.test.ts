import {
  APP_PROTOCOL_PATHS,
  fillPath,
  type ToolResult,
  ToolResultSchema,
} from '@ismou-workspace/contracts';
import {
  EMAIL_TYPE_ID,
  MAIL_EMAIL_TOOLS,
  MAIL_MAILBOX_TOOLS,
  MAILBOX_TYPE_ID,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import { createFakeImap } from './support/fake-imap';
import {
  ADA,
  createMailTest,
  json,
  linkedMailbox,
  type MailTest,
  PROVIDED_EMAILS,
} from './support/mail-test-app';

interface Call {
  entity?: string;
  parent?: string;
  input?: Record<string, unknown>;
}

const TOOLS = { ...MAIL_EMAIL_TOOLS, ...MAIL_MAILBOX_TOOLS };
type ToolName = keyof typeof TOOLS;

async function call(test: MailTest, name: ToolName, { input = {}, ...target }: Call) {
  const type = name in MAIL_MAILBOX_TOOLS ? MAILBOX_TYPE_ID : EMAIL_TYPE_ID;
  const path = fillPath(APP_PROTOCOL_PATHS.providedTool, { type, tool: name });
  return test.app.request(path, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await test.core.providerToken({
        ownerId: ADA,
        permission: `${type}:${TOOLS[name].permission}`,
      })}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ...target, input }),
  });
}

async function run(test: MailTest, name: ToolName, options: Call): Promise<ToolResult> {
  const response = await call(test, name, options);
  expect(response.status, await response.clone().text()).toBe(200);
  return ToolResultSchema.parse(await response.json());
}

/** Runs what a result says takes it back. */
function undo(test: MailTest, result: ToolResult) {
  const { tool, ...target } = result.undo as NonNullable<ToolResult['undo']>;
  return run(test, tool as ToolName, target);
}

const dataOf = (result: ToolResult) => result.entity?.data as Record<string, unknown>;

async function ready() {
  const test = await createMailTest();
  const mailbox = await test.hostedMailbox(ADA, 'ada@example.org');
  return { test, mailbox };
}

async function received(test: MailTest) {
  const mailbox = test.services.mailboxes.owned(ADA)[0];
  if (!mailbox) throw new Error('No mailbox');
  await test.services.delivery.notify(
    mailbox.id,
    Buffer.from(
      'From: Bob <bob@elsewhere.net>\r\nTo: ada@example.org, eve@elsewhere.net\r\nSubject: Lunch\r\nMessage-ID: <1@elsewhere.net>\r\n\r\nNoon?\r\n',
    ),
  );
  const list = await json<{ entities: { id: string }[] }>(
    test.provider('GET', `${PROVIDED_EMAILS}?folder=inbox`),
  );
  return list.entities[0]?.id as string;
}

describe('the tools', () => {
  it('writes a draft, signed, and throws it away again', async () => {
    const { test, mailbox } = await ready();
    test.services.mailboxes.update(mailbox.id, { signature: '<p>Ada</p>' });

    const written = await run(test, 'write_draft', {
      parent: mailbox.id,
      input: { to: ['bob@elsewhere.net'], subject: 'Hi', text: 'Hello' },
    });

    const id = written.entity?.id as string;
    expect(dataOf(written)).toMatchObject({ draft: true, subject: 'Hi' });
    expect((await test.services.emails.raw(id)).toString()).toContain('Ada');
    await undo(test, written);
    expect(test.services.emails.find(id)?.trashedAt).not.toBeNull();
  });

  it('holds what it sends, so it can be taken back', async () => {
    const { test, mailbox } = await ready();

    const sent = await run(test, 'send', {
      parent: mailbox.id,
      input: { to: ['bob@elsewhere.net'], subject: 'Hi', text: 'Hello' },
    });

    expect(dataOf(sent).sending).toMatchObject({ state: 'held' });
    const cancelled = await undo(test, sent);
    expect(dataOf(cancelled).sending).toBeNull();
    const again = await run(test, 'send_draft', { entity: cancelled.entity?.id });
    expect(again.undo?.tool).toBe('cancel_send');
    await run(test, 'cancel_send', { entity: again.entity?.id });
    await test.leave();
    expect(test.sent).toEqual([]);
  });

  it('replies to the sender, or to everyone, quoted and in the conversation', async () => {
    const { test } = await ready();
    const email = await received(test);

    const one = await run(test, 'reply', { entity: email, input: { text: 'Yes' } });
    const all = await run(test, 'reply', { entity: email, input: { text: 'Yes', all: true } });

    expect(dataOf(one)).toMatchObject({
      subject: 'Re: Lunch',
      inReplyTo: '1@elsewhere.net',
      to: [{ address: 'bob@elsewhere.net' }],
      cc: [],
    });
    expect(dataOf(all).cc).toMatchObject([{ address: 'eve@elsewhere.net' }]);
    expect((await test.services.emails.raw(one.entity?.id as string)).toString()).toContain(
      'Noon?',
    );
  });

  it('marks, stars, moves, trashes and restores, each taken back', async () => {
    const { test } = await ready();
    const email = await received(test);
    const stored = () => test.services.emails.find(email);
    const folder = () => test.services.emails.findFolder(stored()?.folderId ?? '');

    const read = await run(test, 'mark_read', { entity: email, input: { read: true } });
    expect(stored()?.seen).toBe(true);
    await undo(test, read);
    expect(stored()?.seen).toBe(false);

    const starred = await run(test, 'star', { entity: email, input: { starred: true } });
    await undo(test, starred);
    expect(stored()?.flagged).toBe(false);

    const moved = await run(test, 'move', { entity: email, input: { folder: 'Work/Bills' } });
    expect(folder()?.name).toBe('Bills');
    await undo(test, moved);
    expect(folder()?.role).toBe('inbox');

    const archived = await run(test, 'archive', { entity: email });
    expect(folder()?.role).toBe('archive');
    await undo(test, archived);

    const trashed = await run(test, 'trash', { entity: email });
    expect(folder()?.role).toBe('trash');
    const restored = await undo(test, trashed);
    expect(folder()?.role).toBe('inbox');
    expect(restored.undo?.tool).toBe('trash');
  });

  it('names the email where a linked server put it', async () => {
    const imap = createFakeImap();
    imap.add('INBOX', { subject: 'Elsewhere' });
    const test = await createMailTest({ connectImap: imap.connect });
    linkedMailbox(test, ADA);
    const list = await json<{ entities: { id: string }[] }>(
      test.provider('GET', `${PROVIDED_EMAILS}?folder=inbox`),
    );

    const trashed = await run(test, 'trash', { entity: list.entities[0]?.id });
    expect(trashed.undo?.entity).toBe(trashed.entity?.id);
    expect(imap.subjects('Trash')).toEqual(['Elsewhere']);
    await undo(test, trashed);

    expect(imap.subjects('INBOX')).toEqual(['Elsewhere']);
  });

  it('makes a folder and deletes it', async () => {
    const { test, mailbox } = await ready();
    const names = () => test.services.emails.folders(mailbox.id).map(({ name }) => name);

    const made = await run(test, 'create_folder', { entity: mailbox.id, input: { name: 'Work' } });
    expect(names()).toContain('Work');
    await undo(test, made);

    expect(names()).not.toContain('Work');
    const missing = await call(test, 'delete_folder', {
      entity: mailbox.id,
      input: { name: 'Nope' },
    });
    expect(missing.status).toBe(422);
  });

  it('unsubscribes by email, held like any other', async () => {
    const { test, mailbox } = await ready();
    await test.services.delivery.notify(
      mailbox.id,
      Buffer.from(
        'From: News <news@shop.test>\r\nTo: ada@example.org\r\nSubject: Sale\r\nList-Unsubscribe: <mailto:off@shop.test>\r\n\r\nBuy\r\n',
      ),
    );
    const list = await json<{ entities: { id: string }[] }>(
      test.provider('GET', `${PROVIDED_EMAILS}?folder=inbox`),
    );

    const left = await run(test, 'unsubscribe', { entity: list.entities[0]?.id });

    expect(left.undo?.tool).toBe('cancel_send');
    await undo(test, left);
    await test.leave();
    expect(test.sent).toEqual([]);
  });
});
