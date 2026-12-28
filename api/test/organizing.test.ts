import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  EMAIL_TYPE_ID,
  type Email,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailBulkResult,
  type MailFolderDeletion,
  type MailFolderList,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  json,
  type MailTest,
  PROVIDED_EMAILS,
  providedEntity,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

const dataOf = (entity: ProviderEntity) => entity.data as Email;

function actions(test: MailTest, mailboxId: string) {
  const operation = async <Result>(name: string, body: unknown, method = 'POST') => {
    const response = await test.provider(
      method,
      providedOperation(MAILBOX_TYPE_ID, mailboxId, name),
      { ownerId: ADA, body, permission: `${MAILBOX_TYPE_ID}:write` },
    );
    return (response.status === 204 ? undefined : await response.json()) as Result;
  };
  return {
    bulk: (ids: (string | null)[], action: string, folder?: string) =>
      operation<MailBulkResult>(MAILBOX_OPERATIONS.bulk, { ids, action, folder }),
    markRead: (folder: string) =>
      operation<MailBulkResult>(MAILBOX_OPERATIONS.markRead, { folder }),
    deleteFolder: (id: string) =>
      operation<MailFolderDeletion>(MAILBOX_OPERATIONS.deleteFolder, { id }),
    createFolder: (name: string) =>
      operation<{ id: string }>(MAILBOX_OPERATIONS.createFolder, { name }),
    folders: async () => {
      const response = await test.provider(
        'GET',
        providedOperation(MAILBOX_TYPE_ID, mailboxId, MAILBOX_OPERATIONS.folders),
        { ownerId: ADA },
      );
      return (await json<MailFolderList>(response)).folders;
    },
    list: async (query: string) => {
      const response = await test.provider(
        'GET',
        `${PROVIDED_EMAILS}?mailbox=${mailboxId}&${query}`,
        { ownerId: ADA },
      );
      return (await json<ProviderEntityList>(response)).entities;
    },
  };
}

async function setup() {
  const test = await createMailTest();
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const [received] = await test.services.delivery.deliver({
    raw: Buffer.from('From: bob@elsewhere.net\r\nSubject: Received\r\n\r\nHi\r\n'),
    mailboxes: [ada],
  });
  const mail = actions(test, ada.id);
  const folderIdOf = (role: string) =>
    test.services.emails.folderByRole(ada.id, role as 'inbox')?.id;
  const draft = (subject: string) =>
    writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: 'bob@elsewhere.net', name: null }],
      subject,
      html: '<p>Notes</p>',
    });
  const folderOf = async (id: string) =>
    dataOf(
      await json<ProviderEntity>(
        test.provider('GET', providedEntity(EMAIL_TYPE_ID, id), { ownerId: ADA }),
      ),
    ).folders[0];
  return { test, ada, mail, received: received ?? '', draft, folderIdOf, folderOf };
}

describe('changing many emails at once', () => {
  it('answers where each was and what it is now, only for what changed', async () => {
    const { mail, received, folderIdOf } = await setup();
    expect(await mail.bulk([received, 'missing'], 'move', 'archive')).toEqual({
      done: [{ previousId: received, id: received, previousFolder: folderIdOf('inbox') }],
      failed: ['missing'],
    });
    // It lies there already.
    expect(await mail.bulk([received], 'move', 'archive')).toEqual({ done: [], failed: [] });
    expect((await mail.bulk([received], 'read')).done).toHaveLength(1);
    expect((await mail.bulk([received], 'read')).done).toHaveLength(0);
    expect((await mail.bulk([received], 'unflag')).done).toHaveLength(0);
    // Not in the trash: nothing to restore.
    expect((await mail.bulk([received], 'restore')).done).toHaveLength(0);
  });

  it('restores a received, a sent and a draft email where they were', async () => {
    const { test, mail, received, draft, folderIdOf, folderOf } = await setup();
    const sent = await draft('Sent');
    await test.services.sending.send(
      test.services.mailboxes.require(dataOf(sent).mailboxId),
      sent.id,
      ADA,
      null,
    );
    await test.leave();
    const unsent = await draft('Unsent');
    await mail.bulk([received], 'move', 'archive');
    const ids = [received, sent.id, unsent.id];
    expect((await mail.bulk(ids, 'trash')).done).toHaveLength(3);
    // Trashed already: it stays, rather than go for good.
    expect((await mail.bulk(ids, 'trash')).done).toHaveLength(0);
    expect(await mail.list('folder=trash')).toHaveLength(3);
    expect((await mail.bulk(ids, 'restore')).done).toHaveLength(3);
    expect(await folderOf(received)).toBe(folderIdOf('archive'));
    expect(await folderOf(sent.id)).toBe(folderIdOf('sent'));
    expect(await folderOf(unsent.id)).toBe(folderIdOf('drafts'));
  });

  it('restores where told, a draft into the drafts only', async () => {
    const { mail, received, draft, folderIdOf, folderOf } = await setup();
    const unsent = await draft('Unsent');
    await mail.bulk([received, unsent.id], 'trash');
    expect((await mail.bulk([unsent.id], 'restore', 'inbox')).failed).toEqual([unsent.id]);
    await mail.bulk([received], 'restore', 'archive');
    expect(await folderOf(received)).toBe(folderIdOf('archive'));
  });

  it('cancels the sending of what is thrown away', async () => {
    const { test, mail, draft } = await setup();
    const later = await draft('Later');
    await test.services.sending.send(
      test.services.mailboxes.require(dataOf(later).mailboxId),
      later.id,
      ADA,
      new Date('2999-01-01T00:00:00Z'),
    );
    await test.leave();
    await mail.bulk([later.id], 'trash');
    expect(await mail.list('sending=scheduled')).toEqual([]);
  });

  it('makes the folders a `name:` move names, parents first', async () => {
    const { mail, received } = await setup();
    const [done] = (await mail.bulk([received], 'move', 'name:Work/Invoices')).done;
    const folders = await mail.folders();
    const work = folders.find((folder) => folder.name === 'Work');
    expect(folders.find((folder) => folder.name === 'Invoices')?.parentId).toBe(work?.id);
    // The same path, whatever its case, is the same folder.
    expect((await mail.bulk([received], 'move', 'name:work/INVOICES')).done).toEqual([]);
    await mail.bulk([done?.id ?? ''], 'move', done?.previousFolder);
    expect(await mail.list('folder=inbox')).toHaveLength(1);
  });

  it('marks a whole folder read, saying which were not', async () => {
    const { mail, received } = await setup();
    const marked = await mail.markRead('inbox');
    expect(marked.done.map((entry) => entry.id)).toEqual([received]);
    expect((await mail.markRead('inbox')).done).toEqual([]);
    await mail.bulk(
      marked.done.map((entry) => entry.id),
      'unread',
    );
    expect(await mail.list('unread=true')).toHaveLength(1);
  });

  it('deletes a folder and says what bringing it back needs', async () => {
    const { mail, received } = await setup();
    await mail.bulk([received], 'move', 'name:Work/Invoices');
    const work = (await mail.folders()).find((folder) => folder.name === 'Work');
    const deleted = await mail.deleteFolder(work?.id ?? '');
    expect(deleted.folders).toEqual([
      { path: 'Work', emails: [] },
      { path: 'Work/Invoices', emails: [received] },
    ]);
    expect(await mail.list('folder=trash')).toHaveLength(1);
    for (const folder of deleted.folders) {
      await mail.bulk(
        folder.emails.length ? folder.emails : ['none'],
        'restore',
        `name:${folder.path}`,
      );
    }
    expect(await mail.list('folder=name:work/invoices')).toHaveLength(1);
  });
});

describe('who sees a mailbox among all inboxes', () => {
  it('is each account’s own choice', async () => {
    const { test, ada } = await setup();
    const response = await test.provider(
      'PUT',
      providedOperation(MAILBOX_TYPE_ID, ada.id, MAILBOX_OPERATIONS.visibility),
      { ownerId: ADA, body: { visible: false }, permission: `${MAILBOX_TYPE_ID}:read` },
    );
    expect(response.status).toBe(204);
    const mailbox = await json<ProviderEntity>(
      test.provider('GET', providedEntity(MAILBOX_TYPE_ID, ada.id), { ownerId: ADA }),
    );
    expect(mailbox.data).toMatchObject({ visible: false });
  });
});
