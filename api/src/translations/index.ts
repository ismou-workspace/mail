import type { Locale } from '@ismou-workspace/contracts';
import { CHECK_WORDS } from './checks';
import { en, type Words } from './en';
import { fr } from './fr';

export const WORDS: Record<Locale, Words> = { en, fr };

/** What a check found, in a language. */
export function checkText(
  { key, params }: { key: string; params: Record<string, string> },
  locale: Locale,
): string {
  const words: Record<string, string> = CHECK_WORDS[locale];
  return (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? '');
}

export type { Words };
