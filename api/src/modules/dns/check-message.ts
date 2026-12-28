import type { CHECK_WORDS } from '../../translations/checks';

/** What a check found: a key of the checks' words, and what it names. */
export interface CheckMessage {
  key: keyof typeof CHECK_WORDS.en;
  params: Record<string, string>;
}

export const checkMessage = (
  key: CheckMessage['key'],
  params: Record<string, string> = {},
): CheckMessage => ({ key, params });
