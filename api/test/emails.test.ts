import type { ProviderEntity, ProviderEntityList } from '@ismou-workspace/contracts';
import {
  EMAIL_OPERATIONS,
  EMAIL_TYPE_ID,
  type Email,
  MAILBOX_OPERATIONS,
  MAILBOX_TYPE_ID,
  type MailBody,
  type MailBulkResult,
  type Mailbox,
  type MailFolderList,
  type MailSendResult,
} from '@ismou-workspace/mail-contracts';
import { describe, expect, it } from 'vitest';
import {
  ADA,
  createMailTest,
  DOMAIN,
  draftForm,
  GRACE,
  HOSTNAME,
  json,
  type MailTest,
  PROVIDED_EMAILS,
  PROVIDED_MAILBOXES,
  providedEntity,
  providedOperation,
  writeDraft,
} from './support/mail-test-app';

const dataOf = (entity: ProviderEntity) => entity.data as Email;

async function list(test: MailTest, ownerId: string, query: string) {
  const response = await test.provider('GET', `${PROVIDED_EMAILS}?${query}`, { ownerId });
  expect(response.status).toBe(200);
  return (await json<ProviderEntityList>(response)).entities;
}

async function sendDraft(test: MailTest, ownerId: string, id: string, body: unknown = {}) {
  return test.provider('POST', providedOperation(EMAIL_TYPE_ID, id, EMAIL_OPERATIONS.send), {
    ownerId,
    permission: `${EMAIL_TYPE_ID}:send`,
    body,
  });
}

/** Ada and Grace each with a mailbox on the platform's domain. */
async function twoMailboxes() {
  const test = await createMailTest();
  const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
  const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
  return { test, ada, grace };
}

describe('hosted mailboxes, as a provider', () => {
  it('are listed with their folders and what they can do', async () => {
    const { test, ada } = await twoMailboxes();
    const { entities } = await json<ProviderEntityList>(
      test.provider('GET', PROVIDED_MAILBOXES, { ownerId: ADA }),
    );
    expect(entities).toHaveLength(1);
    expect(entities[0]?.data as Mailbox).toMatchObject({
      address: `ada@${DOMAIN}`,
      source: 'hosted',
      capabilities: { send: true, threads: true },
      status: { state: 'ok' },
      unread: 0,
      quota: { used: 0, limit: null },
    });
    const { folders } = await json<MailFolderList>(
      test.provider('GET', providedOperation(MAILBOX_TYPE_ID, ada.id, MAILBOX_OPERATIONS.folders), {
        ownerId: ADA,
      }),
    );
    expect(folders.map(({ role }) => role)).toEqual([
      'inbox',
      'drafts',
      'sent',
      'archive',
      'spam',
      'trash',
    ]);
    // Grace's mailbox isn't Ada's.
    expect(
      (await test.provider('GET', providedEntity(MAILBOX_TYPE_ID, ada.id), { ownerId: GRACE }))
        .status,
    ).toBe(410);
  });

  it('write drafts, and send them to mailboxes here at once', async () => {
    const { test, ada, grace } = await twoMailboxes();
    const draft = await writeDraft(
      test,
      ADA,
      ada.id,
      {
        from: `ada@${DOMAIN}`,
        to: [{ address: `grace@${DOMAIN}`, name: 'Grace' }],
        subject: 'Engines',
        html: '<p>The <b>Analytical</b> Engine weaves algebraic patterns.</p>',
      },
      [new File(['notes'], 'notes.txt', { type: 'text/plain' })],
    );
    expect(dataOf(draft)).toMatchObject({
      draft: true,
      subject: 'Engines',
      attachments: [{ name: 'notes.txt', inline: false }],
    });

    const result = await json<MailSendResult>(sendDraft(test, ADA, draft.id));
    expect(result).toEqual({ id: draft.id, state: 'held', at: expect.any(String) });
    await test.leave();
    const [sent] = await list(test, ADA, `mailbox=${ada.id}&folder=sent`);
    expect(dataOf(sent as ProviderEntity)).toMatchObject({ draft: false, unread: false });

    const [received] = await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`);
    expect(dataOf(received as ProviderEntity)).toMatchObject({
      subject: 'Engines',
      from: { address: `ada@${DOMAIN}` },
      unread: true,
      snippet: 'The Analytical Engine weaves algebraic patterns.',
    });
    // Signed with the domain's key on its way.
    const raw = await test.provider(
      'GET',
      providedOperation(EMAIL_TYPE_ID, received?.id ?? '', EMAIL_OPERATIONS.raw),
      { ownerId: GRACE },
    );
    expect(await raw.text()).toMatch(/^DKIM-Signature: .*d=example\.org/m);
    const body = await json<MailBody>(
      test.provider(
        'GET',
        providedOperation(EMAIL_TYPE_ID, received?.id ?? '', EMAIL_OPERATIONS.body),
        { ownerId: GRACE },
      ),
    );
    expect(body.html).toContain('<b>Analytical</b>');
    const attachment = await test.provider(
      'GET',
      `${providedOperation(EMAIL_TYPE_ID, received?.id ?? '', EMAIL_OPERATIONS.attachment)}?id=0`,
      { ownerId: GRACE },
    );
    expect(attachment.headers.get('content-disposition')).toMatch(
      /^attachment; filename="notes.txt"/,
    );
    expect(await attachment.text()).toBe('notes');
    expect(test.sent).toHaveLength(0);
    expect(test.activities.some(({ action }) => action === 'mail:email-sent')).toBe(true);
  });

  it('queue what goes elsewhere: signed, without its Bcc, to each domain’s servers', async () => {
    const { test, ada } = await twoMailboxes();
    test.dns.setMx('gmail.test', 'mx.gmail.test');
    test.dns.setA('mx.gmail.test', '198.51.100.5');
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: 'charles@gmail.test', name: null }],
      bcc: [{ address: 'secret@gmail.test', name: null }],
      subject: 'Notes',
      html: '<p>Note G.</p>',
    });
    await sendDraft(test, ADA, draft.id);
    await test.leave();
    await test.services.outbound.idle();
    expect(test.sent).toHaveLength(1);
    const [delivery] = test.sent;
    expect(delivery?.target).toMatchObject({
      host: '198.51.100.5',
      servername: 'mx.gmail.test',
      port: 25,
      name: HOSTNAME,
    });
    expect(delivery?.envelope).toEqual({
      from: `ada@${DOMAIN}`,
      to: ['charles@gmail.test', 'secret@gmail.test'],
    });
    const text = delivery?.raw.toString('utf8') ?? '';
    expect(text).toMatch(/^DKIM-Signature:/);
    expect(text).not.toMatch(/^Bcc:/im);
    // The sender's own copy keeps it.
    const [sent] = await list(test, ADA, `mailbox=${ada.id}&folder=sent`);
    expect(dataOf(sent as ProviderEntity).bcc).toEqual([
      { address: 'secret@gmail.test', name: null },
    ]);
    // Delivered: no longer listed.
    expect(test.services.outbound.list().items).toEqual([]);
  });

  it('bounce what a server refuses for good, and try again what it defers', async () => {
    const { test, ada } = await twoMailboxes();
    test.dns.setMx('gmail.test', 'mx.gmail.test');
    test.dns.setA('mx.gmail.test', '198.51.100.5');
    test.answers.set('198.51.100.5', ({ envelope }) => ({
      accepted: [],
      rejected: envelope.to.map((address) =>
        address.startsWith('gone')
          ? { address, response: '550 5.1.1 No such user', permanent: true }
          : { address, response: '451 4.7.1 Try later', permanent: false },
      ),
    }));
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [
        { address: 'gone@gmail.test', name: null },
        { address: 'busy@gmail.test', name: null },
      ],
      subject: 'Hello',
      html: '<p>Hi</p>',
    });
    await sendDraft(test, ADA, draft.id);
    await test.leave();
    await test.services.outbound.idle();
    const [item] = test.services.outbound.list().items;
    expect(item?.recipients).toEqual(
      expect.arrayContaining([
        { address: 'gone@gmail.test', state: 'failed', lastError: '550 5.1.1 No such user' },
        { address: 'busy@gmail.test', state: 'deferred', lastError: '451 4.7.1 Try later' },
      ]),
    );
    expect(item?.nextAttemptAt).not.toBeNull();
    // Given up by an administrator: the sender hears of both.
    await test.services.outbound.cancel(item?.id ?? '');
    const inbox = await list(test, ADA, `mailbox=${ada.id}&folder=inbox`);
    expect(dataOf(inbox[0] as ProviderEntity)).toMatchObject({
      subject: 'Undelivered: Hello',
      from: { address: `mailer-daemon@${HOSTNAME}` },
    });
  });

  it('send to at most the daily number of recipients', async () => {
    const { test, ada } = await twoMailboxes();
    await test.configureServer({ dailyRecipientLimit: 1 });
    const recipients = [
      { address: `grace@${DOMAIN}`, name: null },
      { address: `ada@${DOMAIN}`, name: null },
    ];
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: recipients,
      subject: 'Too many',
      html: '',
    });
    expect((await sendDraft(test, ADA, draft.id)).status).toBe(429);
    // Still a draft.
    expect(
      dataOf(
        await json<ProviderEntity>(
          test.provider('GET', providedEntity(EMAIL_TYPE_ID, draft.id), { ownerId: ADA }),
        ),
      ).draft,
    ).toBe(true);
  });

  it('only send from the mailbox’s own addresses', async () => {
    const { test, ada } = await twoMailboxes();
    const response = await test.provider('POST', `${PROVIDED_EMAILS}?parent=${ada.id}`, {
      ownerId: ADA,
      body: (() => {
        const form = new FormData();
        form.set('draft', JSON.stringify({ from: `grace@${DOMAIN}`, subject: 'Me' }));
        return form;
      })(),
    });
    expect(response.status).toBe(400);
  });

  it('schedule a draft, and send it when its time comes', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const test = await createMailTest({ now: () => now });
    const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
    const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: `grace@${DOMAIN}`, name: null }],
      subject: 'Later',
      html: '',
    });
    const result = await json<MailSendResult>(
      sendDraft(test, ADA, draft.id, { at: '2026-12-01T12:00:00Z' }),
    );
    expect(result.state).toBe('scheduled');
    await test.services.sending.sendScheduled();
    expect(await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`)).toHaveLength(0);
    now = new Date('2026-12-01T12:00:01Z');
    await test.services.sending.sendScheduled();
    expect(await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`)).toHaveLength(1);
  });

  it('gives a scheduled draft back, saying why, when it cannot be sent', async () => {
    let now = new Date('2026-12-01T10:00:00Z');
    const test = await createMailTest({ now: () => now });
    const ada = await test.hostedMailbox(ADA, `ada@${DOMAIN}`);
    const draft = await writeDraft(test, ADA, ada.id, {
      from: `ada@${DOMAIN}`,
      to: [{ address: 'charles@gmail.test', name: null }],
      subject: 'Too late',
      html: '',
    });
    const schedule = (at: string) => json<MailSendResult>(sendDraft(test, ADA, draft.id, { at }));
    const drafts = async () =>
      (await list(test, ADA, `mailbox=${ada.id}&folder=drafts`)).map(dataOf);
    await schedule('2026-12-01T12:00:00Z');
    // Its limit is passed by the time it leaves.
    await test.configureServer({ dailyRecipientLimit: 0 });
    now = new Date('2026-12-01T12:00:01Z');
    await test.services.sending.sendScheduled();
    expect(await drafts()).toMatchObject([
      { sending: null, unread: true, sendError: expect.stringContaining('0 recipients a day') },
    ]);
    await test.configureServer({ dailyRecipientLimit: 100 });
    await schedule('2026-12-01T14:00:00Z');
    // Waiting to leave, it isn't a draft to finish.
    expect(await drafts()).toEqual([]);
    const [waiting] = await list(test, ADA, `mailbox=${ada.id}&sending=scheduled`);
    expect(dataOf(waiting as ProviderEntity)).toMatchObject({
      sendError: null,
      sending: { state: 'scheduled', at: '2026-12-01T14:00:00.000Z' },
    });
  });
});

describe('hosted emails', () => {
  async function inboxOfGrace(subjects: string[]) {
    const { test, ada, grace } = await twoMailboxes();
    for (const subject of subjects) {
      const draft = await writeDraft(test, ADA, ada.id, {
        from: `ada@${DOMAIN}`,
        to: [{ address: `grace@${DOMAIN}`, name: null }],
        subject,
        html: `<p>About ${subject.toLowerCase()}.</p>`,
      });
      await sendDraft(test, ADA, draft.id);
      await test.leave();
    }
    return { test, ada, grace };
  }

  it('are found by words and operators', async () => {
    const { test, grace } = await inboxOfGrace([
      'Bernoulli numbers',
      'Difference engine',
      'Jacquard looms',
    ]);
    const found = async (search: string) =>
      (await list(test, GRACE, `mailbox=${grace.id}&search=${encodeURIComponent(search)}`)).map(
        (entity) => dataOf(entity).subject,
      );
    expect(await found('bernou')).toEqual(['Bernoulli numbers']);
    expect(await found('subject:engine')).toEqual(['Difference engine']);
    // Sent within the same second, their order is the ids'.
    expect((await found(`from:ada about -looms`)).sort()).toEqual([
      'Bernoulli numbers',
      'Difference engine',
    ]);
    expect(await found('is:unread looms')).toEqual(['Jacquard looms']);
  });

  it('page by date, mark, move and go to the trash', async () => {
    const { test, grace } = await inboxOfGrace(['One', 'Two', 'Three']);
    const first = await list(test, GRACE, `mailbox=${grace.id}&folder=inbox&limit=2`);
    expect(first).toHaveLength(2);
    const rest = await list(
      test,
      GRACE,
      `mailbox=${grace.id}&folder=inbox&before=${encodeURIComponent(dataOf(first[1] as ProviderEntity).date)}`,
    );
    expect(rest.map((entity) => entity.id)).not.toContain(first[0]?.id);

    const id = first[0]?.id ?? '';
    const updated = await json<ProviderEntity>(
      test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, id), {
        ownerId: GRACE,
        body: { unread: false, flagged: true, folder: 'archive' },
      }),
    );
    expect(dataOf(updated)).toMatchObject({ unread: false, flagged: true });
    expect(await list(test, GRACE, `mailbox=${grace.id}&folder=archive`)).toHaveLength(1);

    const bulk = await json<MailBulkResult>(
      test.provider('POST', providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.bulk), {
        ownerId: GRACE,
        body: { ids: [id, 'missing'], action: 'trash' },
      }),
    );
    expect(bulk).toMatchObject({ done: [{ previousId: id, id }], failed: ['missing'] });
    // The trash leaves lists unless asked for.
    expect(
      (await list(test, GRACE, `mailbox=${grace.id}`)).map((entity) => entity.id),
    ).not.toContain(id);
    expect(await list(test, GRACE, `mailbox=${grace.id}&folder=trash`)).toHaveLength(1);
    const emptied = await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.emptyFolder),
      {
        ownerId: GRACE,
        body: { folder: 'trash' },
      },
    );
    expect(emptied.status).toBe(204);
    expect(await list(test, GRACE, `mailbox=${grace.id}&folder=trash`)).toHaveLength(0);
  });

  it('keep drafts and sent emails in their folder: they are trashed, never moved', async () => {
    const { test, ada, grace } = await twoMailboxes();
    const bulk = (body: unknown) =>
      json<MailBulkResult>(
        test.provider('POST', providedOperation(MAILBOX_TYPE_ID, ada.id, MAILBOX_OPERATIONS.bulk), {
          ownerId: ADA,
          body,
        }),
      );
    const draftOf = (subject: string) =>
      writeDraft(test, ADA, ada.id, {
        from: `ada@${DOMAIN}`,
        to: [{ address: `grace@${DOMAIN}`, name: 'Grace' }],
        subject,
        html: '<p>Notes</p>',
      });
    const draft = await draftOf('Kept');
    expect(await bulk({ ids: [draft.id], action: 'move', folder: 'archive' })).toEqual({
      done: [],
      failed: [draft.id],
    });
    expect(await bulk({ ids: [draft.id], action: 'trash' })).toMatchObject({
      done: [{ previousId: draft.id }],
    });
    const moved = await test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, draft.id), {
      ownerId: ADA,
      body: { folder: 'inbox' },
    });
    expect(moved.status).toBe(400);

    // Sent, it stays in Sent; nothing moves into Drafts or Sent.
    const sent = await draftOf('Sent');
    await json<MailSendResult>(sendDraft(test, ADA, sent.id));
    await test.leave();
    expect(await bulk({ ids: [sent.id], action: 'move', folder: 'archive' })).toMatchObject({
      failed: [sent.id],
    });
    expect(await bulk({ ids: [sent.id], action: 'trash' })).toMatchObject({
      done: [{ previousId: sent.id }],
    });
    const received = (await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`))[0]?.id ?? '';
    for (const folder of ['drafts', 'sent']) {
      const result = await json<MailBulkResult>(
        test.provider(
          'POST',
          providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.bulk),
          { ownerId: GRACE, body: { ids: [received], action: 'move', folder } },
        ),
      );
      expect(result.failed).toEqual([received]);
    }

    // Deleted, it is gone.
    expect(await bulk({ ids: [draft.id], action: 'delete' })).toMatchObject({
      done: [{ previousId: draft.id }],
      failed: [],
    });
  });

  it('thread replies with what they answer', async () => {
    const { test, ada, grace } = await inboxOfGrace(['Question']);
    const [question] = await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`);
    const reply = await writeDraft(test, GRACE, grace.id, {
      from: `grace@${DOMAIN}`,
      to: [{ address: `ada@${DOMAIN}`, name: null }],
      subject: 'Re: Question',
      html: '<p>Answer.</p>',
      replyTo: question?.id ?? null,
    });
    await sendDraft(test, GRACE, reply.id);
    await test.leave();
    const answered = await json<ProviderEntity>(
      test.provider('GET', providedEntity(EMAIL_TYPE_ID, question?.id ?? ''), { ownerId: GRACE }),
    );
    expect(dataOf(answered).answered).toBe(true);
    const [original] = await list(test, ADA, `mailbox=${ada.id}&folder=sent`);
    const thread = await list(test, ADA, `thread=${dataOf(original as ProviderEntity).threadId}`);
    expect(thread.map((entity) => dataOf(entity).subject).sort()).toEqual([
      'Question',
      'Re: Question',
    ]);
  });

  it('keep a reply in its conversation when its draft is taken up again', async () => {
    const { test, grace } = await inboxOfGrace(['Question']);
    const [question] = await list(test, GRACE, `mailbox=${grace.id}&folder=inbox`);
    const written = {
      from: `grace@${DOMAIN}`,
      to: [{ address: `ada@${DOMAIN}`, name: null }],
      subject: 'Re: Question',
      html: '<p>Answer.</p>',
    };
    const draft = await writeDraft(test, GRACE, grace.id, {
      ...written,
      replyTo: question?.id ?? null,
    });
    // As a composer reopening it saves it: without saying what it answers.
    const rewrite = async () => {
      const response = await test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, draft.id), {
        ownerId: GRACE,
        body: draftForm({ ...written, html: '<p>Better answer.</p>' }),
      });
      expect(response.status).toBe(200);
      return dataOf(await json<ProviderEntity>(response));
    };
    const threading = {
      inReplyTo: dataOf(draft).inReplyTo,
      references: dataOf(draft).references,
      threadId: dataOf(draft).threadId,
    };
    expect(threading.inReplyTo).toBe(dataOf(question as ProviderEntity).messageId);
    expect(await rewrite()).toMatchObject(threading);

    // The email answered may be gone by then.
    const bulk = await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.bulk),
      {
        ownerId: GRACE,
        permission: `${MAILBOX_TYPE_ID}:write`,
        body: { ids: [question?.id], action: 'trash' },
      },
    );
    expect(bulk.status).toBe(200);
    expect(await rewrite()).toMatchObject(threading);
    const gone = await test.provider(
      'POST',
      providedOperation(MAILBOX_TYPE_ID, grace.id, MAILBOX_OPERATIONS.bulk),
      {
        ownerId: GRACE,
        permission: `${MAILBOX_TYPE_ID}:write`,
        body: { ids: [question?.id], action: 'delete' },
      },
    );
    expect(gone.status).toBe(200);
    expect(await rewrite()).toMatchObject(threading);
  });

  it('manage folders', async () => {
    const { test, ada } = await twoMailboxes();
    const operation = (name: string) => providedOperation(MAILBOX_TYPE_ID, ada.id, name);
    const created = await json<{ id: string }>(
      test.provider('POST', operation(MAILBOX_OPERATIONS.createFolder), {
        ownerId: ADA,
        body: { name: 'Projects' },
      }),
    );
    const child = await json<{ id: string; parentId: string }>(
      test.provider('POST', operation(MAILBOX_OPERATIONS.createFolder), {
        ownerId: ADA,
        body: { name: 'Engine', parentId: created.id },
      }),
    );
    expect(child.parentId).toBe(created.id);
    const loop = await test.provider('POST', operation(MAILBOX_OPERATIONS.updateFolder), {
      ownerId: ADA,
      body: { id: created.id, parentId: child.id },
    });
    expect(loop.status).toBe(400);
    expect(
      (
        await test.provider('POST', operation(MAILBOX_OPERATIONS.deleteFolder), {
          ownerId: ADA,
          body: { id: created.id },
        })
      ).status,
    ).toBe(200);
    const { folders } = await json<MailFolderList>(
      test.provider('GET', operation(MAILBOX_OPERATIONS.folders), { ownerId: ADA }),
    );
    expect(folders.map(({ name }) => name)).not.toContain('Engine');
  });
});

describe('what a list takes', () => {
  const HOUR = 60 * 60 * 1000;
  const start = Date.parse('2026-12-01T09:00:00Z');

  /** Grace's mailbox with what these parameters tell apart, an hour between each. */
  async function filled() {
    const test = await createMailTest();
    const grace = await test.hostedMailbox(GRACE, `grace@${DOMAIN}`);
    const work = test.services.emails.createFolder(grace.id, 'Work', null);
    test.services.emails.createFolder(grace.id, 'Invoices', work.id);
    let hours = 0;
    const receive = async (subject: string, headers: string[], files: string[] = []) => {
      hours += 1;
      const boundary = 'b0';
      const body = files.length
        ? [
            `Content-Type: multipart/mixed; boundary="${boundary}"`,
            '',
            `--${boundary}`,
            'Content-Type: text/plain',
            '',
            'Hello',
            ...files.flatMap((name) => [
              `--${boundary}`,
              'Content-Type: application/octet-stream',
              `Content-Disposition: attachment; filename="${name}"`,
              '',
              'data',
            ]),
            `--${boundary}--`,
          ]
        : ['', 'Hello'];
      const raw = [
        `Subject: ${subject}`,
        `Message-ID: <${hours}@elsewhere.net>`,
        `Date: ${new Date(start + hours * HOUR).toUTCString()}`,
        ...headers,
        ...body,
        '',
      ].join('\r\n');
      const [id] = await test.services.delivery.deliver({
        raw: Buffer.from(raw),
        mailboxes: [grace],
      });
      return id ?? '';
    };
    const to = `To: grace@${DOMAIN}`;
    const plain = await receive('Plain', ['From: Ada <Ada@Elsewhere.net>', to]);
    const files = await receive('Files', ['From: bob@elsewhere.net', to], ['a.pdf']);
    const copied = await receive('Copied', [
      'From: carol@elsewhere.net',
      to,
      'Cc: Dan <dan@elsewhere.net>',
    ]);
    const asked = await receive('Asked', ['From: erin@elsewhere.net', to]);
    test.services.emails.update(asked, { expectsReply: true });
    const filed = await receive('Filed', ['From: ada@elsewhere.net', to]);
    const invoices = test.services.emails.folderByPath(grace.id, 'work/invoices');
    test.services.emails.update(filed, { folderId: invoices?.id ?? '' });
    const subjects = async (query: string) =>
      (await list(test, GRACE, query)).map((entity) => dataOf(entity).subject);
    return { test, grace, plain, files, copied, asked, subjects };
  }

  it('each parameter, alone and with a page', async () => {
    const { test, subjects, plain, asked } = await filled();
    const page = `limit=1&before=${encodeURIComponent(new Date(start + 5 * HOUR).toISOString())}`;

    test.services.emails.update(plain, { seen: true });
    expect(await subjects('unread=true')).toEqual(['Filed', 'Asked', 'Copied', 'Files']);
    expect(await subjects(`unread=true&${page}`)).toEqual(['Asked']);

    test.services.emails.update(asked, { flagged: true });
    expect(await subjects(`flagged=true&${page}`)).toEqual(['Asked']);

    expect(await subjects('attachments=true')).toEqual(['Files']);
    expect(await subjects(`attachments=true&${page}`)).toEqual(['Files']);

    expect(await subjects('needsReply=true')).toEqual(['Asked']);
    expect(await subjects(`needsReply=true&${page}`)).toEqual(['Asked']);

    expect(await subjects('with=ada@elsewhere.net,DAN@elsewhere.net')).toEqual([
      'Filed',
      'Copied',
      'Plain',
    ]);
    expect(await subjects(`with=ada@elsewhere.net,dan@elsewhere.net&${page}`)).toEqual(['Copied']);

    expect(await subjects('folder=name:WORK/invoices')).toEqual(['Filed']);
    expect(await subjects('search=in:Work/Invoices')).toEqual(['Filed']);
    expect(await subjects('search=dans:work/invoices')).toEqual(['Filed']);
    expect(await subjects('folder=name:Nowhere')).toEqual([]);
    expect(await subjects(`folder=name:work&${page}`)).toEqual([]);
  });

  it('looks in the trash and the spam only when asked', async () => {
    const { test, subjects, asked } = await filled();
    const [spam] = await list(test, GRACE, 'search=subject:asked');
    await test.provider('PATCH', providedEntity(EMAIL_TYPE_ID, spam?.id ?? asked), {
      ownerId: GRACE,
      body: { folder: 'spam' },
    });
    expect(await subjects('search=asked')).toEqual([]);
    expect(await subjects('search=in:anywhere+asked')).toEqual(['Asked']);
    expect(await subjects('with=erin@elsewhere.net')).toEqual([]);
    expect(await subjects('needsReply=true')).toEqual([]);
  });

  it('knows an email that is answered no longer waits', async () => {
    const { test, grace, subjects, asked } = await filled();
    const answered = test.services.emails.find(asked);
    const reply = [
      `From: grace@${DOMAIN}`,
      'To: erin@elsewhere.net',
      'Subject: Re: Asked',
      `In-Reply-To: <${answered?.messageId}>`,
      `Date: ${new Date(start + 9 * HOUR).toUTCString()}`,
      '',
      'Yes.',
    ].join('\r\n');
    await test.services.delivery.deliver({ raw: Buffer.from(reply), mailboxes: [grace] });
    expect(await subjects('needsReply=true')).toEqual([]);
  });

  it('leaves out the mailboxes the reader hides', async () => {
    const { test, grace, subjects } = await filled();
    test.services.mailboxes.setVisible(grace.id, ADA, false);
    expect(await subjects('visible=true&limit=1')).toEqual(['Filed']);
    test.services.mailboxes.setVisible(grace.id, GRACE, false);
    expect(await subjects('visible=true')).toEqual([]);
    expect(await subjects('limit=1')).toEqual(['Filed']);
  });
});
