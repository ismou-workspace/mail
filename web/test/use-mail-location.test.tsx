import { entityKey } from '@ismou-workspace/app-react';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { useMailLocation } from '../src/features/emails/use-mail-location';

const wrapperAt = (url: string) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>;
  };

const box = { providerId: 'mail', ownerId: 'ada', id: 'box' };

describe('where the mail screen stands', () => {
  it('lists the inboxes of every mailbox by default, with nothing open', () => {
    const { result } = renderHook(() => useMailLocation(), { wrapper: wrapperAt('/') });

    expect(result.current).toMatchObject({
      mailboxKey: null,
      folder: 'inbox',
      search: '',
      open: undefined,
    });
  });

  it('reads the mailbox, folder, search and open email from the address', () => {
    const key = entityKey(box);
    const url = `/emails/mail/ada/e1?mailbox=${encodeURIComponent(key)}&folder=sent&q=invoice`;

    const { result } = renderHook(() => useMailLocation(), { wrapper: wrapperAt(url) });

    expect(result.current).toMatchObject({
      mailboxKey: key,
      folder: 'sent',
      search: 'invoice',
      open: { providerId: 'mail', ownerId: 'ada', emailId: 'e1' },
    });
  });

  it('writes a folder without the search, the inbox being left out, and an email with the list', () => {
    const key = entityKey(box);
    const { result } = renderHook(() => useMailLocation(), {
      wrapper: wrapperAt(`/?mailbox=${encodeURIComponent(key)}&folder=sent&q=invoice`),
    });

    expect(result.current.folderTo(undefined)).toBe('/');
    expect(result.current.folderTo(box)).toBe(`/?mailbox=${encodeURIComponent(key)}`);
    expect(result.current.folderTo(box, 'f1')).toBe(
      `/?mailbox=${encodeURIComponent(key)}&folder=f1`,
    );
    expect(result.current.emailTo({ providerId: 'google', ownerId: 'ada', id: 'e 2' })).toBe(
      `/emails/google/ada/e%202?mailbox=${encodeURIComponent(key)}&folder=sent&q=invoice`,
    );
  });

  it('searches within the mailbox and folder, an empty search clearing it', () => {
    const { result } = renderHook(() => useMailLocation(), { wrapper: wrapperAt('/?folder=sent') });

    act(() => result.current.setSearch('  invoice '));
    expect(result.current).toMatchObject({ search: 'invoice', folder: 'sent' });
    act(() => result.current.setSearch('   '));
    expect(result.current).toMatchObject({ search: '', folder: 'sent' });
  });
});
