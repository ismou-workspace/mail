import {
  DEFAULT_MAIL_PREFERENCES,
  type MailPreferences,
  type MailPreferencesChangeSchema,
} from '@ismou-workspace/mail-contracts/api';
import { eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';
import type { MailDatabase } from '../../database/mail-database';
import { preferences } from './preferences.entity';

/** Whether a sender matches one of a list's entries: its address, or `@` its domain. */
export function senderMatches(address: string, entries: readonly string[]): boolean {
  const lower = address.toLowerCase();
  const domain = lower.slice(lower.lastIndexOf('@'));
  return entries.some((entry) => entry === lower || entry === domain);
}

type ParsedChange = z.output<typeof MailPreferencesChangeSchema>;

/** How many senders one list holds (`MailPreferencesSchema`). */
const RULES_MAX = 1000;

/** Each account's mail preferences: the defaults until it changes one. */
export function createPreferencesService(database: MailDatabase) {
  function get(accountId: string): MailPreferences {
    const row = database
      .select()
      .from(preferences)
      .where(eq(preferences.accountId, accountId))
      .get();
    return { ...DEFAULT_MAIL_PREFERENCES, ...row?.data };
  }

  /** What `change` leaves out stays as it is. */
  function set(accountId: string, change: Partial<MailPreferences>): MailPreferences {
    const next = { ...get(accountId), ...change };
    database
      .insert(preferences)
      .values({ accountId, data: next })
      .onConflictDoUpdate({ target: preferences.accountId, set: { data: next } })
      .run();
    return next;
  }

  /** A list of senders with one added or removed. */
  function withRule(rules: readonly string[], change: { add: string } | { remove: string }) {
    if ('remove' in change) return rules.filter((rule) => rule !== change.remove);
    if (rules.includes(change.add)) return [...rules];
    if (rules.length >= RULES_MAX) {
      throw new HTTPException(409, { message: `A list holds at most ${RULES_MAX} senders.` });
    }
    return [...rules, change.add];
  }

  return {
    get,
    set,

    /** Adds or removes senders, one list at a time: two open pages never erase each other's. */
    change(accountId: string, change: ParsedChange): MailPreferences {
      const current = get(accountId);
      return set(accountId, {
        ...(change.imageSenders
          ? { imageSenders: withRule(current.imageSenders, change.imageSenders) }
          : {}),
        ...(change.blockedSenders
          ? { blockedSenders: withRule(current.blockedSenders, change.blockedSenders) }
          : {}),
      });
    },

    delete(accountId: string): void {
      database.delete(preferences).where(eq(preferences.accountId, accountId)).run();
    },
  };
}

export type PreferencesService = ReturnType<typeof createPreferencesService>;
