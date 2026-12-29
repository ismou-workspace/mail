import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { email, mailbox, provider, renderMailApp } from './support/mail-app';

const box = mailbox();

const write = async (options: Parameters<typeof renderMailApp>[0] = {}) => {
  const app = renderMailApp({ mailboxes: [box], emails: [], ...options });
  await screen.findByRole('button', { name: 'New email' });
  fireEvent.click(screen.getByRole('button', { name: 'New email' }));
  const to = await screen.findByRole('textbox', { name: 'To' });
  return { app, to };
};

const type = (field: Element, value: string) => fireEvent.change(field, { target: { value } });

describe('the composer', () => {
  it('refuses what has no recipient, and keeps what was typed as a pill', async () => {
    const { to } = await write();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Add at least one recipient')).toBeTruthy();
    expect(to.getAttribute('aria-invalid')).toBe('true');
    type(to, 'ada@example.org');
    fireEvent.keyDown(to, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove ada@example.org' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Write a message first')).toBeTruthy();
  });

  it('hints what to write in a recipient field, and signs with the name without a signature', async () => {
    const { to } = await write();
    expect(to.getAttribute('placeholder')).toBe('Name or email address');
    expect(screen.getByText('Signature: Ada')).toBeTruthy();
  });

  it('saves a draft, sends it, and reopens as it was on undo', async () => {
    const draft = email(box, { draft: true, folders: ['drafts'], subject: 'Saturday' });
    const { app, to } = await write({
      intercept: (request) =>
        request.method === 'POST' && request.path.endsWith('mail.email/mail')
          ? Response.json({ provider: provider('mail', 'Mail'), entity: draft }, { status: 201 })
          : undefined,
    });
    app.state.emails.push(draft);
    type(to, 'ada@example.org');
    fireEvent.keyDown(to, { key: 'Enter' });
    type(screen.getByRole('textbox', { name: 'Subject' }), 'Saturday');
    type(screen.getByRole('textbox', { name: 'Message' }), 'At four.');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(app.requests('POST', '/send')).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(app.requests('POST', 'cancel-send')).toHaveLength(1));
    expect(
      ((await screen.findByRole('textbox', { name: 'Message' })) as HTMLTextAreaElement).value,
    ).toBe('At four.');
    expect(screen.getByRole('button', { name: 'Remove ada@example.org' })).toBeTruthy();
  });

  it('refuses files heavier than the server takes', async () => {
    const { to } = await write({
      intercept: (request) =>
        request.path.endsWith('/api/mail/limits')
          ? Response.json({ maxEmailBytes: 10 * 1024 * 1024 })
          : undefined,
    });
    type(to, 'ada@example.org');
    fireEvent.keyDown(to, { key: 'Enter' });
    const film = new File(['x'], 'film.mov');
    Object.defineProperty(film, 'size', { value: 8 * 1024 * 1024 });
    fireEvent.drop(to, { dataTransfer: { files: [film] } });
    await waitFor(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      expect(screen.getByText(/the limit is about 7 MB/)).toBeTruthy();
    });
  });

  it('offers no Drive links to people without an account here', async () => {
    const { to } = await write({
      providers: [provider('mail', 'Mail'), provider('drive', 'Drive')],
    });
    type(to, 'far@elsewhere.example');
    fireEvent.keyDown(to, { key: 'Enter' });
    const film = new File(['x'], 'film.mov', { type: 'video/quicktime' });
    Object.defineProperty(film, 'size', { value: 26 * 1024 * 1024 });
    fireEvent.drop(to, { dataTransfer: { files: [film] } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText('Attachments too large')).toBeTruthy();
    expect(
      await screen.findByText(
        'far@elsewhere.example has no account here and won’t be able to open the links.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use Drive links' })).toBeNull();
  });
});

describe('attachments', () => {
  afterEach(() => vi.unstubAllGlobals());

  const other = mailbox({ address: 'work@example.com', name: 'Work' });
  const choose = async (address: string) => {
    fireEvent.click(screen.getByText('Cc, Bcc, sender and schedule'));
    fireEvent.keyDown(screen.getByRole('button', { name: /From/ }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: new RegExp(address) }));
  };

  it('offers a reopened draft the addresses of its own mailbox only', async () => {
    const draft = email(box, { draft: true, folders: ['drafts'], subject: 'Saturday' });
    renderMailApp({ mailboxes: [box, other], emails: [draft], path: '/drafts' });
    fireEvent.click(await screen.findByText('Saturday'));
    await screen.findByRole('textbox', { name: 'To' });
    fireEvent.click(screen.getByText('Cc, Bcc, sender and schedule'));
    fireEvent.keyDown(screen.getByRole('button', { name: /From/ }), { key: 'Enter' });
    expect(await screen.findByRole('menuitemcheckbox', { name: /ada@example.com/ })).toBeTruthy();
    expect(screen.queryByRole('menuitemcheckbox', { name: /work@example.com/ })).toBeNull();
  });

  it('makes a new draft again in the mailbox chosen after it was saved', async () => {
    const drafts = [box, other].map((one) => email(one, { draft: true, folders: ['drafts'] }));
    let made = 0;
    const { app, to } = await write({
      mailboxes: [box, other],
      intercept: (request) =>
        request.method === 'POST' && request.path.endsWith('mail.email/mail')
          ? Response.json(
              { provider: provider('mail', 'Mail'), entity: drafts[made++] },
              { status: 201 },
            )
          : undefined,
    });
    type(to, 'ada@example.org');
    fireEvent.keyDown(to, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Save the draft' }));
    await screen.findByText(/Draft saved/);
    await choose('work@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save the draft' }));
    await waitFor(() => expect(app.requests('POST', 'bulk')).toHaveLength(1));
    expect(app.requests('POST', 'mail.email/mail')).toHaveLength(2);
    expect(app.requests('POST', 'bulk')[0]?.body).toMatchObject({
      ids: [drafts[0]?.id],
      action: 'trash',
    });
  });

  it('show how much of them went up, and are the draft’s once there', async () => {
    const draft = email(box, { draft: true, folders: ['drafts'], subject: 'Film' });
    const uploads: FakeUpload[] = [];
    vi.stubGlobal(
      'XMLHttpRequest',
      class extends FakeUpload {
        constructor() {
          super();
          uploads.push(this);
        }
      },
    );
    const { to } = await write({
      intercept: (request) =>
        request.method === 'POST' && request.path.endsWith('mail.email/mail')
          ? Response.json({ provider: provider('mail', 'Mail'), entity: draft }, { status: 201 })
          : undefined,
    });
    fireEvent.drop(to, { dataTransfer: { files: [new File(['x'], 'film.mov')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save the draft' }));
    await waitFor(() => expect(uploads).toHaveLength(1));
    const sent = uploads[0] as FakeUpload;
    expect(sent.url).toContain('/save');
    act(() => sent.progress(0.4));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    act(() => sent.answer(200, draft.data));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(screen.queryByText(/film\.mov/)).toBeNull();
  });
});

/** An upload that waits to be told how far it got and how it ended. */
class FakeUpload extends EventTarget {
  url = '';
  status = 0;
  responseText = '';
  withCredentials = false;
  upload = new EventTarget();
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  send() {}
  abort() {}
  progress(share: number) {
    this.upload.dispatchEvent(
      new ProgressEvent('progress', { lengthComputable: true, loaded: share * 100, total: 100 }),
    );
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.dispatchEvent(new Event('load'));
  }
}
