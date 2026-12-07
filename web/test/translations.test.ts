import { untranslated } from '@ismou-workspace/translations';
import { describe, expect, it } from 'vitest';
import { en } from '../src/translations/en';
import { fr } from '../src/translations/fr';

describe('translations', () => {
  it('translates every text into French', () => {
    expect(untranslated(en, fr)).toEqual([]);
  });
});
