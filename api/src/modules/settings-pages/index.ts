import type { SettingsDefinition } from '@ismou-workspace/app-server';
import type { SettingsScope } from '@ismou-workspace/contracts';
import { createAccountSettings } from './account.settings';
import { createAdministrationSettings } from './administration.settings';
import type { SettingsContext } from './context';

/** Mail's settings, as the core draws them: the `settings` of the platform. */
export function createSettings(
  context: SettingsContext,
  appId: string,
): Record<SettingsScope, SettingsDefinition> {
  return {
    account: createAccountSettings(context, appId),
    administration: createAdministrationSettings(context),
  };
}
