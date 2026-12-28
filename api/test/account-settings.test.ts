import type { SettingsValue } from '@ismou-workspace/contracts';
import { describe, expect, it } from 'vitest';
import { en } from '../src/translations/en';
import { fr } from '../src/translations/fr';
import { ADA, createMailTest, GRACE } from './support/mail-test-app';
import { actionsOf, fieldOf, listOf, settingsOf } from './support/settings';

describe('the account’s settings', () => {
  it('shows an account with nothing, in its language', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    const overview = await settings.overview({ locale: 'fr' });
    const page = await settings.page('main');

    expect(overview.summary).toBe('0 boîte');
    expect(overview.attention).toBeUndefined();
    expect(listOf(page, 'mailboxes').empty?.title).toBe(en.account.noMailbox);
    expect(actionsOf(page)).toContain('connect-mailbox');
    // No domain takes an address yet.
    expect(actionsOf(page)).not.toContain('create-address');
  });

  it('lists the account’s mailboxes and domains, another’s left out', async () => {
    const test = await createMailTest();
    await test.configureServer();
    await test.verifiedDomain('open.test', 'everyone');
    const mine = await test.hostedMailbox(ADA, 'ada@open.test');
    await test.hostedMailbox(GRACE, 'grace@open.test');
    await test.services.domains.create({ name: 'ada.test' }, ADA);

    const settings = settingsOf(test);
    const page = await settings.page('main');
    const overview = await settings.overview();

    expect(listOf(page, 'mailboxes').items.map((item) => item.id)).toEqual([mine.id]);
    expect(listOf(page, 'domains').items.map((item) => item.title)).toEqual(['ada.test']);
    expect(overview.summary).toBe('1 mailbox, 1 domain');
    expect(overview.entries).toContainEqual({
      label: 'ada@open.test',
      page: 'mailbox',
      of: mine.id,
    });
    expect(actionsOf(page)).toEqual(
      expect.arrayContaining(['create-address', 'connect-mailbox', 'add-domain']),
    );
  });

  it('saves what is written and read, and keeps the value out of the activity log', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    const changes: Record<string, SettingsValue>[] = [
      { 'undo-seconds': '30' },
      { 'sign-replies': false },
      { 'hide-images': false },
      { 'trash-days': 'never' },
    ];
    for (const values of changes) {
      expect((await settings.set('main', values)).status).toBe(200);
    }

    expect(test.services.preferences.get(ADA)).toMatchObject({
      undoSeconds: 30,
      signReplies: false,
      remoteImages: 'always',
      trashDays: null,
    });
    expect((await settings.set('main', { 'undo-seconds': '12' })).status).toBe(422);
    expect(test.activities.at(-1)).toMatchObject({
      action: 'mail:settings-changed',
      details: { field: 'trash-days' },
    });
    expect(JSON.stringify(test.activities)).not.toContain('never');
  });

  it('blocks a sender and takes it back, searched by its words', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    const refused = await settings.act('block-address', { input: { rule: 'no one' } });
    expect(refused.status).toBe(422);
    const added = await settings.act('block-address', { input: { rule: '@Spam.test' } });
    expect(added.result?.undo).toEqual({
      action: 'unblock',
      call: { input: { rule: '@spam.test' } },
    });
    await settings.act('block-address', { input: { rule: 'bob@else.test' } });

    const page = await settings.page('blocked');
    expect(listOf(page, 'rules').items.map((item) => item.description)).toEqual([
      en.rules.entireDomain,
      undefined,
    ]);
    const found = await settings.list('blocked', 'rules', 'bob');
    expect(found.items.map((item) => item.id)).toEqual(['bob@else.test']);

    await settings.act('unblock', { in: { list: 'rules', item: 'bob@else.test' } });
    expect(test.services.preferences.get(ADA).blockedSenders).toEqual(['@spam.test']);
    // What adding answered takes it back.
    await settings.act('unblock', added.result?.undo?.call);
    expect(test.services.preferences.get(ADA).blockedSenders).toEqual([]);
  });

  it('keeps the senders whose images show', async () => {
    const test = await createMailTest();
    const settings = settingsOf(test);

    await settings.act('add-image-sender', { input: { rule: 'news@shop.test' } });
    expect(listOf(await settings.page('images'), 'rules').items).toHaveLength(1);
    await settings.act('remove-image-sender', {
      in: { list: 'rules', item: 'news@shop.test' },
    });

    expect(test.services.preferences.get(ADA).imageSenders).toEqual([]);
    expect(fieldOf(await settings.page('main'), 'hide-images')).toBeDefined();
  });

  it('has every word in French', () => {
    const paths = (words: object, at = ''): string[] =>
      Object.entries(words).flatMap(([key, value]) =>
        typeof value === 'object' ? paths(value, `${at}${key}.`) : [`${at}${key}`],
      );

    expect(paths(fr)).toEqual(paths(en));
  });
});
