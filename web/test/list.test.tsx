import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { email, json, mailbox, NADIA, provider, renderMailApp } from './support/mail-app';

const box = mailbox();
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe('the list', () => {
  it('shows the inbox by day, the unread marked, and names a shared mailbox', async () => {
    const shared = mailbox({ address: 'family@example.com' }, { ownerId: NADIA });
    renderMailApp({
      mailboxes: [box, shared],
      emails: [
        email(box, { subject: 'Hens', unread: true }),
        email(shared, { subject: 'Canteen', date: hoursAgo(24 * 30) }),
      ],
    });
    expect(await screen.findByText('Hens')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Earlier' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Unread' })).toBeTruthy();
    expect(screen.getByText('family@example.com')).toBeTruthy();
  });

  it('asks each place with its own parameters', async () => {
    const app = renderMailApp({ path: '/starred' });
    await screen.findByText('No starred emails');
    expect(app.requests('GET', 'mail.email').at(-1)?.search.get('flagged')).toBe('true');
    await app.router.navigate('/folders/Home');
    await screen.findByText('Nothing here yet');
    expect(app.requests('GET', 'mail.email').at(-1)?.search.get('folder')).toBe('name:Home');
    await app.router.navigate('/scheduled');
    await screen.findByText('Nothing scheduled');
    expect(app.requests('GET', 'mail.email').at(-1)?.search.get('sending')).toBe('scheduled');
    await app.router.navigate('/?only=unread,reply');
    await screen.findByText('No matching emails');
    const asked = app.requests('GET', 'mail.email').at(-1)?.search;
    expect([asked?.get('unread'), asked?.get('needsReply'), asked?.get('visible')]).toEqual([
      'true',
      'true',
      'true',
    ]);
  });

  it('prefixes what didn’t leave, and lists who drafts are written to', async () => {
    renderMailApp({
      path: '/sent',
      mailboxes: [box],
      emails: [
        email(box, {
          subject: 'Hall',
          folders: ['sent'],
          to: [{ address: 'hall@example.org', name: 'Hall' }],
          delivery: {
            state: 'delayed',
            recipients: [],
            since: hoursAgo(5),
            nextAttemptAt: null,
            givesUpAt: null,
          },
        }),
      ],
    });
    expect(await screen.findByText('To Hall')).toBeTruthy();
    expect(screen.getByText('Late:')).toBeTruthy();
  });

  it('says there is no mailbox yet', async () => {
    renderMailApp({ mailboxes: [] });
    expect(await screen.findByText('No mailbox yet')).toBeTruthy();
  });

  it('says a mailbox or a source doesn’t answer, and the others still work', async () => {
    const broken = mailbox({
      address: 'club@example.org',
      source: 'imap',
      status: { state: 'error', message: 'The password is refused.' },
    });
    renderMailApp({
      mailboxes: [broken],
      providers: [provider('mail', 'Mail'), provider('google', 'Google', { available: false })],
      emails: [email(broken, { subject: 'Key' })],
    });
    expect(await screen.findByText(/club@example.org isn’t responding/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Fix' }).getAttribute('href')).toBe(
      `http://core.test/settings/apps/mail/mailbox?of=${broken.id}`,
    );
    expect(screen.getByText('Google isn’t responding. The others still work.')).toBeTruthy();
  });

  it('says the emails couldn’t be loaded', async () => {
    renderMailApp({
      intercept: ({ path }) => (path.endsWith('mail.email') ? json({}, 500) : undefined),
    });
    expect(
      await screen.findByText('Couldn’t load your emails', {}, { timeout: 15_000 }),
    ).toBeTruthy();
  });

  it('empties the trash after asking, without the shared mailboxes', async () => {
    const shared = mailbox({ address: 'family@example.com' }, { ownerId: NADIA });
    const app = renderMailApp({
      path: '/trash',
      mailboxes: [box, shared],
      emails: [email(box, { subject: 'Old', folders: ['trash'] })],
    });
    await screen.findByText('Items are deleted permanently after 30 days.');
    (await screen.findByRole('button', { name: 'Empty trash' })).click();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1 email will be permanently deleted.')).toBeTruthy();
    within(dialog).getByRole('button', { name: 'Empty trash' }).click();
    expect(await screen.findByText('Trash is empty')).toBeTruthy();
    await waitFor(() => expect(app.requests('POST', 'empty-folder')).toHaveLength(1));
    expect(app.requests('POST', 'empty-folder')[0]?.path).toContain(box.id);
  });
});
