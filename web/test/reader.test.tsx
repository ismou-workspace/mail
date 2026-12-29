import type { Email } from '@ismou-workspace/mail-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ALL_PERMISSIONS,
  email,
  mailbox,
  NADIA,
  provider,
  renderMailApp,
} from './support/mail-app';

const box = mailbox();

function open(data: Partial<Email> = {}, options: Parameters<typeof renderMailApp>[0] = {}) {
  const one = email(box, data);
  const app = renderMailApp({
    mailboxes: [box],
    emails: [one],
    path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
    ...options,
  });
  return { one, app };
}

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();

describe('the reader', () => {
  it('marks read what is opened, and shows its text', async () => {
    const { app } = open({ unread: true });
    expect(await screen.findByText('Some text.')).toBeTruthy();
    await waitFor(() => expect(app.requests('PATCH', 'mail.email')).toHaveLength(1));
    expect(app.requests('PATCH', 'mail.email')[0]?.body).toEqual({ unread: false });
  });

  it('shows the first email beside the list on a computer, still unread', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width'),
      addEventListener() {},
      removeEventListener() {},
    }));
    const app = renderMailApp({
      mailboxes: [box],
      emails: [email(box, { unread: true })],
    });
    expect(await screen.findByText('Some text.')).toBeTruthy();
    expect(app.requests('PATCH', 'mail.email')).toHaveLength(0);
  });

  it('shows a sent email as to its recipient, the time alone today, and no provider', async () => {
    open({
      from: { address: box.data.address, name: 'Ada' },
      to: [{ address: 'grace@example.org', name: 'Grace' }],
      date: new Date().toISOString(),
      folders: ['sent'],
    });
    const head = within(await screen.findByRole('article'));
    expect(head.getByText('Grace')).toBeTruthy();
    expect(head.queryByText('Ada')).toBeNull();
    expect(head.queryByText(/Today at/)).toBeNull();
    expect(head.queryByText(/^via /)).toBeNull();
  });

  it('shows an HTML email in a sandbox without scripts', async () => {
    const one = email(box);
    renderMailApp({
      mailboxes: [box],
      emails: [one],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
      bodies: { [one.id]: { html: '<p>Hello</p>', text: null } },
    });
    const frame = await screen.findByTitle('The email');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts');
  });

  it('shows a plain text as text, its addresses as links', async () => {
    const one = email(box);
    renderMailApp({
      mailboxes: [box],
      emails: [one],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
      bodies: { [one.id]: { html: null, text: 'See https://example.org/menu now' } },
    });
    const link = await screen.findByRole('link', { name: 'https://example.org/menu' });
    expect(link.getAttribute('href')).toBe('https://example.org/menu');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('says when the sender may not be who they claim, and leaves their pictures out', async () => {
    open({ authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' } }, { bodies: {} });
    expect(await screen.findByText('This sender may not be who they claim to be')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Always show' })).toBeNull();
  });

  it('offers the pictures held back', async () => {
    const one = email(box);
    renderMailApp({
      mailboxes: [box],
      emails: [one],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
      bodies: { [one.id]: { html: '<img src="https://t.example/p.png">', text: null } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Show' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show' })).toBeNull());
  });

  it('lets a scheduled email be sent now', async () => {
    const { app } = open({ sending: { state: 'scheduled', at: soon } });
    fireEvent.click(await screen.findByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(app.requests('POST', '/send')[0]?.body).toEqual({ at: null }));
  });

  it('says why a delivery failed, refused or given up', async () => {
    open({
      folders: ['sent'],
      delivery: {
        state: 'failed',
        since: new Date().toISOString(),
        givesUpAt: null,
        nextAttemptAt: soon,
        recipients: [
          { address: 'a@one.example', state: 'failed', error: 'mx.one.example: 550 no' },
          {
            address: 'b@two.example',
            state: 'failed',
            error: 'Gave up after five days: timeout',
          },
        ],
      },
    });
    expect(
      await screen.findByText('a@one.example refused it: mx.one.example: 550 no'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'The server for two.example didn’t respond for 5 days, so Ismou stopped trying.',
      ),
    ).toBeTruthy();
  });

  it('says a mailbox shared to read only is so', async () => {
    const shared = mailbox(
      { address: 'family@example.com' },
      { ownerId: NADIA, access: { permissions: ['read'], via: null } },
    );
    const one = email(shared, { unread: true });
    const app = renderMailApp({
      mailboxes: [shared],
      emails: [one],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
    });
    expect(
      await screen.findByText('This is Nadia’s mailbox. You have view-only access.'),
    ).toBeTruthy();
    expect(app.requests('PATCH', 'mail.email')).toHaveLength(0);
  });

  it('offers no contact card without Contacts, and blocks a sender with undo', async () => {
    const { app } = open(
      {},
      { permissions: ALL_PERMISSIONS, providers: [provider('mail', 'Mail')] },
    );
    fireEvent.keyDown(await screen.findByRole('button', { name: /to you/ }), { key: 'Enter' });
    expect(screen.queryByRole('menuitem', { name: 'Add to contacts' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Block Grace' }));
    await waitFor(() =>
      expect(app.requests('PATCH', 'preferences')[0]?.body).toEqual({
        blockedSenders: { add: 'grace@example.org' },
      }),
    );
  });

  it('saves a file to Drive, and takes it back', async () => {
    const drive = provider('drive', 'Drive');
    const one = email(box, {
      attachments: [
        {
          id: 'f1',
          name: 'plan.pdf',
          contentType: 'application/pdf',
          size: 2048,
          inline: false,
          contentId: null,
        },
      ],
    });
    const file = {
      type: 'drive.item',
      providerId: drive.id,
      ownerId: box.ownerId,
      id: 'd1',
      parent: null,
      url: null,
      createdAt: null,
      updatedAt: null,
      access: { permissions: ['read', 'write'], via: null },
      place: null,
      data: {
        kind: 'file',
        name: 'plan.pdf',
        contentType: 'application/pdf',
        size: 2048,
        width: null,
        height: null,
        durationMs: null,
        hasThumbnail: false,
        contents: null,
        covers: [],
        version: 1,
        contentChangedAt: null,
        trashedAt: null,
        inTrash: false,
        deletesAt: null,
        createdBy: { accountId: box.ownerId, appId: 'mail' },
      },
    };
    const app = renderMailApp({
      mailboxes: [box],
      emails: [one],
      providers: [provider('mail', 'Mail'), drive],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
      intercept: (request) => {
        if (request.method === 'POST' && request.path.endsWith('drive.item/drive')) {
          return Response.json({ provider: drive, entity: file }, { status: 201 });
        }
        return undefined;
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save plan.pdf to Drive' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(app.requests('POST', 'trash')).toHaveLength(1));
  });
});
