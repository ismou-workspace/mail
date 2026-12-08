import {
  DEFAULT_MAIL_PREFERENCES,
  type MailPreferences,
  type MailPreferencesInput,
} from '@ismou-workspace/mail-contracts/api';
import { eq } from 'drizzle-orm';
import type { MailDatabase } from '../../database/mail-database';
import { preferences } from './preferences.entity';

const normalizeSenders = (senders: readonly string[]) => [
  ...new Set(senders.map((sender) => sender.trim().toLowerCase()).filter(Boolean)),
];

/** Whether a sender matches one of a list's entries: its address, or `@` its domain. */
export function senderMatches(address: string, entries: readonly string[]): boolean {
  const lower = address.toLowerCase();
  const domain = lower.slice(lower.lastIndexOf('@'));
  return entries.some((entry) => entry === lower || entry === domain);
}

/** Each account's mail preferences: the defaults until it changes one. */
export function createPreferencesService(database: MailDatabase) {
  return {
    get(accountId: string): MailPreferences {
      const row = database
        .select()
        .from(preferences)
        .where(eq(preferences.accountId, accountId))
        .get();
      // Known fields only: one a former version kept (the undo delay) stays out.
      const { remoteImages, imageSenders, blockedSenders } = {
        ...DEFAULT_MAIL_PREFERENCES,
        ...row?.data,
      };
      return { remoteImages, imageSenders, blockedSenders };
    },

    update(accountId: string, input: MailPreferencesInput): MailPreferences {
      const next: MailPreferences = {
        ...this.get(accountId),
        ...(input.remoteImages !== undefined ? { remoteImages: input.remoteImages } : {}),
        ...(input.imageSenders ? { imageSenders: normalizeSenders(input.imageSenders) } : {}),
        ...(input.blockedSenders ? { blockedSenders: normalizeSenders(input.blockedSenders) } : {}),
      };
      database
        .insert(preferences)
        .values({ accountId, data: next })
        .onConflictDoUpdate({ target: preferences.accountId, set: { data: next } })
        .run();
      return next;
    },

    delete(accountId: string): void {
      database.delete(preferences).where(eq(preferences.accountId, accountId)).run();
    },
  };
}

export type PreferencesService = ReturnType<typeof createPreferencesService>;
