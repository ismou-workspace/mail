import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { email, mailbox, renderMailApp } from './support/mail-app';

const box = mailbox();

describe('the attachment viewer', () => {
  const made: Blob[] = [];
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    HTMLDialogElement.prototype.close = vi.fn();
    URL.createObjectURL = vi.fn((blob: Blob) => `blob:${made.push(blob)}`);
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    made.length = 0;
  });

  it.each([
    ['Plan.pdf', 'application/pdf', 'application/pdf'],
    ['Page.html', 'text/html', 'application/octet-stream'],
  ])('reads %s and types it safely', async (name, contentType, shownAs) => {
    const one = email(box, {
      attachments: [{ id: '0', name, contentType, size: 4, inline: false, contentId: null }],
    });
    renderMailApp({
      mailboxes: [box],
      emails: [one],
      path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
      intercept: (request) =>
        request.path.endsWith('/attachment')
          ? new Response('%PDF', { headers: { 'content-type': 'application/octet-stream' } })
          : undefined,
    });
    fireEvent.click((await screen.findAllByText(name))[0] as HTMLElement);
    await waitFor(() => expect(made.map((blob) => blob.type)).toContain(shownAs));
    expect(made.map((blob) => blob.type)).not.toContain('text/html');
  });
});
