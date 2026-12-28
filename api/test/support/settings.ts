import {
  APP_PROTOCOL_PATHS,
  fillPath,
  type SettingsBlock,
  SettingsListPageSchema,
  SettingsOverviewSchema,
  type SettingsPage,
  SettingsPageSchema,
  SettingsResultSchema,
  type SettingsScope,
  type SettingsValue,
} from '@ismou-workspace/contracts';
import { expect } from 'vitest';
import { ADA, type MailTest } from './mail-test-app';

interface Ask {
  of?: string;
  locale?: 'en' | 'fr';
}

interface Call {
  in?: { list: string; item: string };
  input?: Record<string, SettingsValue>;
}

/** Mail's settings as the core calls them for one account, every answer checked. */
export function settingsOf(test: MailTest, accountId = ADA, scope: SettingsScope = 'account') {
  async function request(
    method: string,
    path: string,
    { of, locale }: Ask = {},
    body?: unknown,
    confirmed?: string,
  ) {
    const query = new URLSearchParams({ ...(of && { of }), ...(locale && { locale }) });
    const headers = new Headers({
      authorization: `Bearer ${await test.core.settingsToken({ accountId, scope, confirmed })}`,
    });
    if (body !== undefined) headers.set('content-type', 'application/json');
    return test.app.request(`${path}?${query}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const pagePath = (page: string) => fillPath(APP_PROTOCOL_PATHS.settingsPage, { scope, page });
  const actionPath = (action: string) =>
    fillPath(APP_PROTOCOL_PATHS.settingsAction, { scope, action });

  return {
    request,

    async overview(ask?: Ask) {
      const path = fillPath(APP_PROTOCOL_PATHS.settingsOverview, { scope });
      const response = await request('GET', path, ask);
      expect(response.status).toBe(200);
      return SettingsOverviewSchema.parse(await response.json());
    },

    async page(name: string, ask?: Ask) {
      const response = await request('GET', pagePath(name), ask);
      expect(response.status).toBe(200);
      return SettingsPageSchema.parse(await response.json());
    },

    pageStatus: async (name: string, ask?: Ask) =>
      (await request('GET', pagePath(name), ask)).status,

    async list(page: string, list: string, query: string) {
      const path = fillPath(APP_PROTOCOL_PATHS.settingsList, { scope, page, list });
      const response = await test.app.request(`${path}?query=${encodeURIComponent(query)}`, {
        headers: {
          authorization: `Bearer ${await test.core.settingsToken({ accountId, scope })}`,
        },
      });
      return SettingsListPageSchema.parse(await response.json());
    },

    async set(
      page: string,
      values: Record<string, SettingsValue>,
      { of, item }: { of?: string; item?: { list: string; item: string } } = {},
    ) {
      return request('PATCH', pagePath(page), { of }, { values, ...(item && { in: item }) });
    },

    /**
     * An action's answer: its status and, when it worked, its result. The core checks the
     * account's password itself and then vouches for that action (`confirmed`); `passwordChecked:
     * false` calls without that, as an unchecked call would.
     */
    async act(
      action: string,
      call: Call = {},
      ask?: Ask,
      { passwordChecked = true }: { passwordChecked?: boolean } = {},
    ) {
      const response = await request(
        'POST',
        actionPath(action),
        ask,
        { input: {}, ...call },
        passwordChecked ? action : undefined,
      );
      const body = await response.json();
      return {
        status: response.status,
        body,
        result: response.status === 200 ? SettingsResultSchema.parse(body) : undefined,
      };
    },

    download: (action: string, ask?: Ask) =>
      request('POST', actionPath(action), ask, { input: {} }),
  };
}

/** Every block of a page, those within others among them. */
export function blocksOf(page: SettingsPage): SettingsBlock[] {
  const walk = (blocks: readonly SettingsBlock[]): SettingsBlock[] =>
    blocks.flatMap((block) => [
      block,
      ...(block.block === 'section' ? walk(block.blocks ?? []) : []),
      ...(block.block === 'more' ? walk(block.blocks) : []),
      ...(block.block === 'views' ? block.views.flatMap((view) => walk(view.blocks)) : []),
    ]);
  return walk(page.blocks);
}

export function listOf(page: SettingsPage, id: string) {
  const list = blocksOf(page).find((block) => block.block === 'list' && block.id === id);
  if (list?.block !== 'list') throw new Error(`No list ${id}`);
  return list;
}

export function fieldOf(page: SettingsPage, id: string) {
  const fields = blocksOf(page).flatMap((block) =>
    block.block === 'section' ? (block.fields ?? []) : [],
  );
  return fields.find((field) => field.kind !== 'unsupported' && field.id === id);
}

/** The ids of the actions a page offers, on itself and its lists. */
export function actionsOf(page: SettingsPage): string[] {
  return blocksOf(page).flatMap((block) => {
    if (block.block === 'section' || block.block === 'list') {
      return (block.actions ?? []).map(({ id }) => id);
    }
    return block.block === 'notice' && block.action ? [block.action.id] : [];
  });
}

export const noticesOf = (page: SettingsPage) =>
  blocksOf(page).flatMap((block) => (block.block === 'notice' ? [block.title] : []));
