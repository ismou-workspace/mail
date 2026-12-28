import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  type Email,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailBulkResult,
  type MailFolderDeletion,
  type MailFolderList,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import { createFakeImap, type FakeImapOptions } from './support/fake-imap';
import {
  ADA,
  createMailTest,
  json,
  linkedMailbox,
  PROVIDED_EMAILS,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

const dataOf = (entity: ProviderEntity) => entity.data as Email;

async function setup(options: FakeImapOptions = {}) {
  const imap = createFakeImap(options);
  const test = await createMailTest({ connectImap: imap.connect });
  const mailbox = linkedMailbox(test, ADA);
  const operation = async <Result>(name: string, body: unknown) => {
    const response = await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, mailbox.id, name),
      { ownerId: ADA, body, permission: `${MAILBOX_TYPE_ID}:write` },
    );
    const answered = response.status === 204 ? undefined : await response.json();
    return { status: response.status, body: answered as Result };
  };
  const list = async (query = '') =>
    (
      await json<ProviderEntityList>(
        test.provider('GET', `${PROVIDED_EMAILS}?mailbox=${mailbox.id}&${query}`, {
          ownerId: ADA,
        }),
      )
    ).entities;
  const idOf = async (subject: string, query = '') =>
    (await list(query)).find((entity) => dataOf(entity).subject === subject)?.id ?? '';
  const bulk = async (ids: (string | null)[], action: string, folder?: string) =>
    (await operation<MailBulkResult>(MAILBOX_OPERATIONS.bulk, { ids, action, folder })).body;
  const folders = async () =>
    (
      await json<MailFolderList>(
        test.provider(
          'GET',
          providedOperation(MAILBOX_TYPE_ID, mailbox.id, MAILBOX_OPERATIONS.folders),
          { ownerId: ADA },
        ),
      )
    ).folders;
  const draft = (subject: string) =>
    writeDraft(test, ADA, mailbox.id, {
      from: 'ada@linked.test',
      to: [{ address: 'bob@elsewhere.net', name: null }],
      subject,
      html: '<p>Notes</p>',
    });
  return { test, imap, mailbox, operation, list, idOf, bulk, folders, draft };
}

describe('a linked mailbox', () => {
  it('moves and restores, each undone by what it answers', async () => {
    const { imap, idOf, bulk } = await setup();
    imap.add('INBOX', { subject: 'Hello' });
    const archived = await bulk([await idOf('Hello')], 'move', 'archive');
    expect(imap.subjects('Archive')).toEqual(['Hello']);
    const [done] = archived.done;
    await bulk([done?.id ?? null], 'move', done?.previousFolder);
    expect(imap.subjects('INBOX')).toEqual(['Hello']);

    const [trashed] = (await bulk([await idOf('Hello')], 'trash')).done;
    expect(imap.subjects('Trash')).toEqual(['Hello']);
    expect((await bulk([trashed?.id ?? null], 'trash')).done).toEqual([]);
    await bulk([trashed?.id ?? null], 'restore', trashed?.previousFolder);
    expect(imap.subjects('INBOX')).toEqual(['Hello']);
    expect((await bulk([await idOf('Hello')], 'restore')).done).toEqual([]);
  });

  it('keeps the drafts thrown away in its own trash, shown with the server’s', async () => {
    const { imap, list, idOf, bulk, folders, draft, operation } = await setup();
    imap.add('Trash', { subject: 'Old' });
    const kept = await draft('Unsent');
    const [done] = (await bulk([kept.id], 'trash')).done;
    expect(done?.id).toBe(kept.id);
    expect((await list('folder=trash')).map((entity) => dataOf(entity).subject)).toEqual([
      'Unsent',
      'Old',
    ]);
    const trash = (await folders()).filter((folder) => folder.role === 'trash');
    expect(trash).toMatchObject([{ total: 2 }]);
    expect(await idOf('Unsent', 'folder=drafts')).toBe('');
    await bulk([kept.id], 'restore', done?.previousFolder);
    expect(await idOf('Unsent', 'folder=drafts')).toBe(kept.id);

    await bulk([kept.id], 'trash');
    expect((await operation(MAILBOX_OPERATIONS.emptyFolder, { folder: 'trash' })).status).toBe(204);
    expect(await list('folder=trash')).toEqual([]);
    expect(imap.subjects('Trash')).toEqual([]);
  });

  it('marks only what changes, and a whole folder read', async () => {
    const { imap, idOf, bulk, operation } = await setup();
    imap.add('INBOX', { subject: 'New' });
    imap.add('INBOX', { subject: 'Seen', flags: ['\\Seen'] });
    expect((await bulk([await idOf('Seen')], 'read')).done).toEqual([]);
    const marked = (
      await operation<MailBulkResult>(MAILBOX_OPERATIONS.markRead, { folder: 'inbox' })
    ).body;
    expect(marked.done).toHaveLength(1);
    await bulk(
      marked.done.map((entry) => entry.id),
      'unread',
    );
    expect(imap.message('INBOX', 'New')?.flags.has('\\Seen')).toBe(false);
  });

  it('makes a `name:` folder on a move, parents first', async () => {
    const { imap, idOf, bulk, list } = await setup();
    imap.add('INBOX', { subject: 'Bill' });
    await bulk([await idOf('Bill')], 'move', 'name:Work/Invoices');
    expect(imap.paths()).toContain('Work');
    expect(imap.subjects('Work/Invoices')).toEqual(['Bill']);
    expect(
      (await list('folder=name:work/invoices')).map((entity) => dataOf(entity).subject),
    ).toEqual(['Bill']);
    expect(await list('folder=name:Nowhere')).toEqual([]);
  });

  it('moves a deleted folder’s emails to the trash first, and brings them back', async () => {
    const { imap, bulk, folders, operation } = await setup();
    imap.createFolder('Work');
    imap.createFolder('Work/Invoices');
    imap.add('Work', { subject: 'Plan' });
    imap.add('Work/Invoices', { subject: 'Bill' });
    const work = (await folders()).find((folder) => folder.name === 'Work');
    const { body } = await operation<MailFolderDeletion>(MAILBOX_OPERATIONS.deleteFolder, {
      id: work?.id,
    });
    expect(imap.paths()).not.toContain('Work/Invoices');
    expect(imap.subjects('Trash').sort()).toEqual(['Bill', 'Plan']);
    expect(body.folders.map((folder) => folder.path)).toEqual(['Work', 'Work/Invoices']);
    for (const folder of body.folders) {
      await bulk(folder.emails, 'restore', `name:${folder.path}`);
    }
    expect(imap.subjects('Work/Invoices')).toEqual(['Bill']);
    expect(imap.subjects('Work')).toEqual(['Plan']);
  });

  it('refuses to delete a folder when the server has no trash', async () => {
    const { imap, folders, operation } = await setup({ folders: { Sent: '\\Sent' } });
    imap.createFolder('Work');
    imap.add('Work', { subject: 'Plan' });
    const work = (await folders()).find((folder) => folder.name === 'Work');
    const response = await operation(MAILBOX_OPERATIONS.deleteFolder, { id: work?.id });
    expect(response.status).toBe(409);
    expect(imap.subjects('Work')).toEqual(['Plan']);
  });

  it('makes a trash for a server without one', async () => {
    const { imap, idOf, bulk } = await setup({ folders: { Sent: '\\Sent' } });
    imap.add('INBOX', { subject: 'Hello' });
    await bulk([await idOf('Hello')], 'trash');
    expect(imap.subjects('Trash')).toEqual(['Hello']);
  });

  it('says it cannot say where a moved email went without UIDPLUS', async () => {
    const { imap, idOf, bulk } = await setup({ uidplus: false });
    imap.add('INBOX', { subject: 'Hello' });
    const id = await idOf('Hello');
    expect((await bulk([id], 'move', 'archive')).done).toMatchObject([
      { previousId: id, id: null },
    ]);
    expect(imap.subjects('Archive')).toEqual(['Hello']);
  });
});
