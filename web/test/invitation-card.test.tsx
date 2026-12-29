import type { InvitationState } from '@ismou-workspace/mail-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { email, json, mailbox, NADIA, renderMailApp, type SentRequest } from './support/mail-app';

const box = mailbox();

const handlers = {
  handlers: [
    {
      appId: 'calendar',
      appName: 'Calendar',
      action: 'look',
      kind: 'invitation',
      iconUrl: 'http://calendar.test/icon.svg',
      url: 'http://calendar.test/handle',
    },
  ],
};

const invitation: InvitationState = {
  known: true,
  method: 'REQUEST',
  status: 'new',
  title: 'Planning',
  start: '2030-03-04T15:00:00.000Z',
  end: '2030-03-04T16:00:00.000Z',
  allDay: false,
  timeZone: 'UTC',
  location: 'Room 2',
  repeats: false,
  count: 1,
  organizer: 'Lee',
  guests: ['Ada'],
  answer: 'needs-action',
  replier: null,
  warning: null,
  url: null,
};

function open(
  answers: (request: SentRequest) => Response,
  envelope: Parameters<typeof email>[2] = {},
  known = handlers,
) {
  const one = email(box, { invitation: true }, envelope);
  return renderMailApp({
    mailboxes: [box],
    emails: [one],
    path: `/emails/${one.providerId}/${one.ownerId}/${one.id}`,
    intercept: (request) => {
      if (request.path.endsWith('mail.invitation/handlers')) return json(known);
      return request.path.includes('/actions/') ? answers(request) : undefined;
    },
  });
}

describe('the invitation card', () => {
  it('shows the invitation and fills the answer given', async () => {
    const app = open(({ path }) =>
      json(path.endsWith('/accept') ? { ...invitation, answer: 'accepted' } : invitation),
    );
    expect(await screen.findByText('Planning')).toBeTruthy();
    expect(screen.getByText('Room 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Accept' }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
    expect(app.requests('POST', '/actions/accept')).toHaveLength(1);
  });

  it('offers no answer when the calendar neither holds the event nor was invited', async () => {
    const app = open(() => json({ ...invitation, known: false }));
    expect(await screen.findByText('Planning')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Maybe' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    expect(app.requests('POST', '/actions/accept')).toHaveLength(0);
  });

  it('takes the answer from the handler that holds the event, not the first', async () => {
    const calendar = {
      appId: 'calendar',
      appName: 'Calendar',
      action: 'look',
      kind: 'invitation',
      iconUrl: 'http://calendar.test/icon.svg',
      url: 'http://calendar.test/handle',
    };
    const two = {
      handlers: [
        { ...calendar, appId: 'google', appName: 'Google', url: 'http://g.test/h' },
        calendar,
      ],
    };
    const app = open(
      (request) => {
        if (!request.path.endsWith('/accept')) {
          const holds = request.search.get('app') === 'calendar';
          return json(holds ? invitation : { ...invitation, known: false });
        }
        return json({ ...invitation, answer: 'accepted' });
      },
      {},
      two,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(app.requests('POST', '/actions/accept')).toHaveLength(1));
    expect(app.requests('POST', '/actions/accept')[0]?.search.get('app')).toBe('calendar');
  });

  it('offers no answer to a cancelled event, and links to it', async () => {
    open(() =>
      json({
        ...invitation,
        method: 'CANCEL',
        status: 'cancelled',
        url: 'http://calendar.test/e',
      }),
    );
    expect(await screen.findByText('This event was cancelled')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open in Calendar' })).toBeTruthy();
  });

  it('warns about a sender who isn’t the organizer, and offers nothing', async () => {
    open(() => json({ ...invitation, warning: 'sender' }));
    expect(await screen.findByText('This doesn’t come from the organizer.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('says what changed, and that the sender couldn’t be checked', async () => {
    open(() => json({ ...invitation, status: 'changed', warning: 'unverified' }));
    expect(await screen.findByText('The time or place changed')).toBeTruthy();
    expect(screen.getByText('We couldn’t check who sent this.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy();
  });

  it('offers no answer to a replaced invitation', async () => {
    open(() => json({ ...invitation, status: 'outdated' }));
    expect(await screen.findByText('This invitation was replaced by a newer one')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it('says who answered', async () => {
    open(() => json({ ...invitation, method: 'REPLY', replier: 'Sam', answer: 'tentative' }));
    expect(await screen.findByText('Sam may come')).toBeTruthy();
  });

  it('adds a published file to a calendar', async () => {
    const app = open(() => json({ ...invitation, method: 'PUBLISH' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add to calendar' }));
    await waitFor(() => expect(app.requests('POST', '/actions/add')).toHaveLength(1));
  });

  it('can be tried again when it can’t be read', async () => {
    open(() => json({ error: { message: 'Down.' } }, 502));
    expect(await screen.findByText('Couldn’t read this invitation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('asks nothing without a calendar, or for another’s mailbox', async () => {
    const none = open(() => json(invitation), {}, { handlers: [] });
    expect(await screen.findByText('Some text.')).toBeTruthy();
    expect(none.requests('POST', '/actions/')).toHaveLength(0);
  });

  it('leaves a shared mailbox’s invitations alone', async () => {
    const app = open(() => json(invitation), { ownerId: NADIA });
    await waitFor(() => expect(app.requests('GET', 'mail.email').length).toBeGreaterThan(0));
    expect(app.requests('POST', '/actions/')).toHaveLength(0);
  });
});
