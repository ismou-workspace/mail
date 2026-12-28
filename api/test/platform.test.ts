import {
  type AccountDataKind,
  APP_PROTOCOL_PATHS,
  TrashEmptiedSchema,
  UsageAnswerSchema,
} from '@ismou-workspace/contracts';
import { describe, expect, it } from 'vitest';
import { createFakeImap } from './support/fake-imap';
import { ADA, createMailTest, linkedMailbox, type MailTest } from './support/mail-test-app';

async function ask(test: MailTest, kind: AccountDataKind, method = 'GET') {
  const path = {
    usage: APP_PROTOCOL_PATHS.usage,
    export: APP_PROTOCOL_PATHS.export,
    trash: APP_PROTOCOL_PATHS.emptyTrash,
  }[kind];
  const token = await test.core.accountDataToken({ accountId: ADA, kind });
  const response = await test.app.request(path, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  return response;
}

/** The files of a tar, by name, as text. */
function filesOf(tar: Uint8Array): Map<string, string> {
  const files = new Map<string, string>();
  const text = (from: number, length: number) =>
    Buffer.from(tar.subarray(from, from + length))
      .toString('utf8')
      .replace(/\0.*$/s, '');
  let longName: string | undefined;
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const size = Number.parseInt(text(at + 124, 12), 8);
    const type = text(at + 156, 1);
    const content = text(at + 512, size);
    if (type === 'x') longName = /\d+ path=(.*)\n/.exec(content)?.[1];
    else {
      const prefix = text(at + 345, 155);
      const name = text(at, 100);
      files.set(longName ?? (prefix ? `${prefix}/${name}` : name), content);
      longName = undefined;
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const EMAIL = (subject: string) =>
  Buffer.from(
    `From: bob@elsewhere.net\r\nTo: ada@example.org\r\nSubject: ${subject}\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\n\r\nHi\r\n`,
  );

async function filled() {
  const imap = createFakeImap();
  imap.add('INBOX', { subject: 'Far' });
  imap.add('Trash', { subject: 'Thrown far' });
  imap.add('Junk', { subject: 'Junk far' });
  const test = await createMailTest({ connectImap: imap.connect });
  const hosted = await test.hostedMailbox(ADA, 'ada@example.org');
  linkedMailbox(test, ADA);
  await test.services.delivery.notify(hosted.id, EMAIL('Kept: a/b'));
  await test.services.delivery.notify(hosted.id, EMAIL('Kept: a/b'));
  await test.services.delivery.notify(hosted.id, EMAIL('Thrown'));
  const thrown = test.services.emails
    .list({ mailboxIds: [hosted.id], limit: 10 })
    .find((row) => row.subject === 'Thrown');
  await test.services.backends.of(hosted).trash(thrown?.id as string);
  return { test, imap, hosted };
}

describe('what the platform asks', () => {
  it('counts what is kept here, the trash apart', async () => {
    const { test, hosted } = await filled();

    const usage = UsageAnswerSchema.parse(await (await ask(test, 'usage')).json());

    expect(usage.bytes).toBe(test.services.mailboxes.require(hosted.id).usedBytes);
    expect(usage.trashBytes).toBeGreaterThan(0);
    expect(usage.trashBytes).toBeLessThan(usage.bytes);
  });

  it('exports every email, a linked mailbox’s from its server', async () => {
    const { test } = await filled();

    const files = filesOf(new Uint8Array(await (await ask(test, 'export')).arrayBuffer()));

    const names = [...files.keys()];
    expect(names).toEqual(
      expect.arrayContaining([
        'ada@example.org/Inbox/2026-12-01 Kept_ a_b.eml',
        'ada@example.org/Inbox/2026-12-01 Kept_ a_b (2).eml',
        'ada@example.org/Trash/2026-12-01 Thrown.eml',
        'ada@linked.test/Inbox/2026-12-01 Far.eml',
        'preferences.json',
      ]),
    );
    expect(files.get('ada@linked.test/Inbox/2026-12-01 Far.eml')).toContain('Subject: Far');
    expect(names.some((name) => name.endsWith('INCOMPLETE.txt'))).toBe(false);
  });

  it('names what a server wouldn’t give', async () => {
    const { test, imap } = await filled();
    imap.state.refuses = true;

    const files = filesOf(new Uint8Array(await (await ask(test, 'export')).arrayBuffer()));

    expect(files.has('ada@linked.test/INCOMPLETE.txt')).toBe(true);
  });

  it('empties every trash, the spam left alone', async () => {
    const { test, imap } = await filled();

    const emptied = TrashEmptiedSchema.parse(await (await ask(test, 'trash', 'POST')).json());

    expect(emptied.items).toBe(2);
    expect(emptied.bytes).toBeGreaterThan(0);
    expect(imap.subjects('Trash')).toEqual([]);
    expect(imap.subjects('Junk')).toEqual(['Junk far']);
  });

  it('deletes the trash after its owner’s days, the spam after 30', async () => {
    let ahead = 0;
    const test = await createMailTest({ now: () => new Date(Date.now() + ahead) });
    const mailbox = await test.hostedMailbox(ADA, 'ada@example.org');
    const backend = test.services.backends.of(mailbox);
    const ids: string[] = [];
    for (const [subject, folder] of [
      ['Thrown', 'trash'],
      ['Junk', 'spam'],
    ] as const) {
      await test.services.delivery.notify(mailbox.id, EMAIL(subject));
      const row = test.services.emails
        .list({ mailboxIds: [mailbox.id], folder: 'inbox', limit: 1 })
        .at(0);
      ids.push(row?.id as string);
      await backend.move(row?.id as string, folder);
    }
    const left = () => ids.map((id) => test.services.emails.find(id) !== undefined);
    const after = async (days: number) => {
      ahead = days * 24 * 60 * 60 * 1000;
      await test.cleanUp();
      return left();
    };

    test.services.preferences.set(ADA, { trashDays: null });
    expect(await after(8)).toEqual([true, true]);
    test.services.preferences.set(ADA, { trashDays: 7 });
    expect(await after(8)).toEqual([false, true]);
    expect(await after(31)).toEqual([false, false]);
  });
});
