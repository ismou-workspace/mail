import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { applies } from '../src/features/actions/use-email-actions';
import type { EmailState } from '../src/features/actions/use-email-state';
import { useRowSwipe } from '../src/features/actions/use-row-swipe';
import { email, mailbox, renderMailApp } from './support/mail-app';

const box = mailbox();
const work = mailbox({ address: 'work@example.com' });

const state = (over: Partial<EmailState> = {}): EmailState => ({
  mailbox: box,
  write: true,
  send: true,
  draft: false,
  sent: false,
  trashed: false,
  spam: false,
  archived: false,
  inbox: true,
  forever: false,
  fixed: false,
  ...over,
});

const list = async (path = '/') => {
  const app = renderMailApp({
    path,
    mailboxes: [box, work],
    emails: [email(box, { subject: 'Hens', unread: true }), email(work, { subject: 'Rota' })],
  });
  await screen.findByText('Hens');
  return app;
};

const press = (key: string, target: Element | Window = window) =>
  fireEvent.keyDown(target, { key });

describe('what each email allows', () => {
  const one = email(box, { unread: true, folders: ['x'] });
  const to = (folder: string) => ({ action: 'move', folder }) as const;
  const ids = () => 'y';

  it('changes only what would change something', () => {
    expect(applies({ action: 'read' }, one, state(), ids)).toBe(true);
    expect(applies({ action: 'unread' }, one, state(), ids)).toBe(false);
    expect(applies({ action: 'read' }, one, state({ write: false }), ids)).toBe(false);
  });

  it('leaves drafts and what was sent where they are, but trashes them', () => {
    expect(applies(to('archive'), one, state({ fixed: true }), ids)).toBe(false);
    expect(applies({ action: 'trash' }, one, state({ fixed: true }), ids)).toBe(true);
    expect(applies({ action: 'trash' }, one, state({ trashed: true }), ids)).toBe(false);
    expect(applies({ action: 'restore' }, one, state({ trashed: true }), ids)).toBe(true);
    expect(applies({ action: 'delete' }, one, state(), ids)).toBe(false);
  });
});

describe('the selection', () => {
  it('archives across mailboxes and undoes each back where it was', async () => {
    const app = await list();
    for (const name of screen.getAllByRole('checkbox', { name: /Select/ })) fireEvent.click(name);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(app.requests('POST', 'bulk')).toHaveLength(4));
    const bodies = app.requests('POST', 'bulk').map((one) => one.body as Record<string, unknown>);
    expect(bodies.map((one) => [one.action, one.folder])).toEqual([
      ['move', 'archive'],
      ['move', 'archive'],
      ['move', 'inbox'],
      ['move', 'inbox'],
    ]);
  });

  it('keeps what can’t apply, and says why when pressed', async () => {
    const theirs = mailbox({}, { access: { permissions: ['read'], via: null } });
    const app = renderMailApp({
      mailboxes: [theirs],
      emails: [email(theirs, { subject: 'Hens' })],
    });
    await screen.findByText('Hens');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Archive/ }));
    expect(await screen.findByText('You have view-only access')).toBeTruthy();
    expect(app.requests('POST', 'bulk')).toHaveLength(0);
  });

  it('says what failed, without offering to undo it', async () => {
    renderMailApp({
      mailboxes: [box],
      emails: [email(box, { subject: 'Hens' })],
      intercept: (request) =>
        request.path.endsWith('bulk')
          ? Response.json({ error: { message: 'No luck.' } }, { status: 500 })
          : undefined,
    });
    await screen.findByText('Hens');
    fireEvent.click(screen.getByRole('checkbox', { name: /Select/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(await screen.findByText(/No luck/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('says what couldn’t be moved along with what was, which can be undone', async () => {
    const emails = [email(box, { subject: 'Hens' }), email(box, { subject: 'Ducks' })];
    renderMailApp({
      mailboxes: [box],
      emails,
      intercept: (request) =>
        request.path.endsWith('bulk')
          ? Response.json({
              done: [{ previousId: emails[0]?.id, id: emails[0]?.id, previousFolder: 'inbox' }],
              failed: [emails[1]?.id],
            })
          : undefined,
    });
    await screen.findByText('Hens');
    for (const name of screen.getAllByRole('checkbox', { name: /Select/ })) fireEvent.click(name);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(await screen.findByText(/1 email couldn’t be moved/)).toBeTruthy();
    expect(screen.getByText(/Archived/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('goes by 500', async () => {
    const many = Array.from({ length: 501 }, (_, at) => email(box, { subject: `n${at}` }));
    const app = renderMailApp({
      mailboxes: [box],
      emails: many,
      intercept: (request) =>
        request.method === 'GET' && request.path.endsWith('mail.email')
          ? Response.json({ providers: [], entities: many })
          : undefined,
    });
    await screen.findByText('n0');
    fireEvent.click(screen.getAllByRole('checkbox', { name: /Select/ })[0] as Element);
    press('Enter', await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Select all' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(app.requests('POST', 'bulk')).toHaveLength(2));
    expect(
      app.requests('POST', 'bulk').map((one) => (one.body as { ids: string[] }).ids.length),
    ).toEqual([500, 1]);
  }, 60_000);
});

describe('the keys', () => {
  it('act on the email the keys are on, and keep silent while typing', async () => {
    const app = await list();
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    press('e', input);
    expect(app.requests('POST', 'bulk')).toHaveLength(0);
    input.remove();
    const row = screen.getByText('Hens').closest('[data-email]') as HTMLElement;
    (row.querySelector('button') as HTMLButtonElement).focus();
    press('s', document.activeElement as Element);
    await waitFor(() =>
      expect(app.requests('POST', 'bulk')[0]?.body).toMatchObject({ action: 'flag' }),
    );
  });
});

describe('swiping a row', () => {
  const pointer = (clientX: number, clientY = 0) =>
    ({ pointerType: 'touch', pointerId: 1, clientX, clientY }) as never;

  const swipe = (x: number, y = 0, sides = { left: vi.fn(), right: vi.fn() }) => {
    const { result } = renderHook(() => useRowSwipe(sides));
    act(() => result.current.props.onPointerDown(pointer(0)));
    act(() => result.current.props.onPointerMove(pointer(x, y)));
    act(() => result.current.props.onPointerUp());
    return sides;
  };

  it('acts past 90 pixels only, and scrolls when mostly vertical', () => {
    expect(swipe(-89).left).not.toHaveBeenCalled();
    expect(swipe(-90).left).toHaveBeenCalled();
    expect(swipe(120).right).toHaveBeenCalled();
    expect(swipe(-100, 200).left).not.toHaveBeenCalled();
  });
});
