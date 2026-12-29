import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { commonFolders, nameTaken } from '../src/features/folders/folder-paths';
import { formOf, searchOf } from '../src/features/search/search-form';
import { email, folder, mailbox, renderMailApp, roleFolders } from './support/mail-app';

const box = mailbox();
const work = mailbox({ address: 'work@example.com' });
const home = () => [...roleFolders(), folder('Home')];

describe('folders', () => {
  it('are one by their path, whatever the case, counts added', () => {
    const invoices = (name: string) => {
      const parent = folder('Work');
      return [parent, { ...folder(name), parentId: parent.id, total: 2 }];
    };
    const common = commonFolders([
      { mailbox: box, folders: invoices('Invoices') },
      { mailbox: work, folders: invoices('invoices') },
    ]);
    expect(common.map((one) => [one.path, one.total, one.in.length])).toEqual([
      ['Work', 0, 2],
      ['Work/Invoices', 4, 2],
    ]);
    expect(nameTaken(common, 'invoices', 'Work/Other')).toBe(true);
    expect(nameTaken(common, 'INVOICES', 'Work/Invoices')).toBe(false);
  });

  it('are renamed and deleted in every mailbox that has them', async () => {
    const app = renderMailApp({
      path: '/folders',
      mailboxes: [box, work],
      folders: { [box.id]: home(), [work.id]: home() },
    });
    fireEvent.keyDown(await screen.findByRole('button', { name: /Home/, expanded: false }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'House' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(app.requests('POST', 'update-folder')).toHaveLength(2));
    await screen.findByText('House');

    fireEvent.keyDown(await screen.findByRole('button', { name: /House/, expanded: false }), {
      key: 'Enter',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(app.requests('POST', 'delete-folder')).toHaveLength(2));
  });
});

describe('the mailboxes', () => {
  it('keep their actions under a button a touch reaches, not only a right click', async () => {
    renderMailApp({
      path: '/folders',
      mailboxes: [box, work],
      folders: { [box.id]: home(), [work.id]: home() },
    });
    fireEvent.keyDown(
      await screen.findByRole('button', { name: `Actions for ${box.data.address}` }),
      {
        key: 'Enter',
      },
    );
    expect(await screen.findByRole('menuitem', { name: 'Hide from All inboxes' })).toBeTruthy();
  });
});

describe('the advanced search', () => {
  it('reads a search into its form and writes it back', () => {
    const form = formOf('from:ada subject:"a b" -spam hello is:unread in:Work/Invoices');
    expect(form).toMatchObject({ from: 'ada', subject: 'a b', unread: true });
    expect(form.folder).toBe('Work/Invoices');
    expect(formOf(searchOf(form).words.join(' ')).words).toBe('hello');
    expect(searchOf(form).excluded).toEqual(['spam']);
  });

  it('shows the results, with no families to narrow them', async () => {
    renderMailApp({
      path: '/search?q=Hens',
      mailboxes: [box],
      emails: [email(box, { subject: 'Hens', unread: true }), email(box, { subject: 'Hens 2' })],
    });
    expect(await screen.findByText('Hens 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Unread/ })).toBeNull();
  });
});
