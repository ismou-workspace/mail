import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { AppPackageSourceSchema, PACKED_FIELDS } from '@ismou-workspace/contracts';
import { describe, expect, it } from 'vitest';
import { mailManifest } from '../src/mail.manifest';

const require = createRequire(import.meta.url);

/** The app's folder: its package file (each release names its runtime and bundle there). */
const APP_FOLDER = resolve(import.meta.dirname, '../..');

describe('the package file', () => {
  // What is written by hand: each release adds its format, platform, runtime and bundle.
  const written = JSON.parse(readFileSync(resolve(APP_FOLDER, 'ismou-app.json'), 'utf8'));
  for (const field of PACKED_FIELDS) delete written[field];
  const source = AppPackageSourceSchema.parse(written);

  it('describes this app, and ships its icon', () => {
    expect(source.id).toBe(mailManifest.id);
    expect(readFileSync(resolve(APP_FOLDER, source.icon ?? ''), 'utf8')).toContain('<svg');
  });

  // The marketplace shows the repository's icon, the app switcher the one the app serves: the
  // design system's mark, which sdk-refresh copies again when a release redraws it.
  it('ships the mark the design system draws for it', () => {
    const mark = require.resolve('@ismou-workspace/ui/favicons/mail.svg');
    expect(readFileSync(resolve(APP_FOLDER, source.icon ?? ''), 'utf8')).toBe(
      readFileSync(mark, 'utf8'),
    );
  });
});
