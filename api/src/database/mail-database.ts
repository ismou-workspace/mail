import { type Database, openDatabase } from '@ismou-workspace/server-kit';
import type { MailConfig } from '../mail.config';
import * as schema from './schema';

export type MailDatabase = Database<typeof schema>;

/** Opens the mail database and applies pending migrations. */
export function openMailDatabase(config: Pick<MailConfig, 'databasePath' | 'migrationsFolder'>) {
  return openDatabase({
    path: config.databasePath,
    schema,
    migrationsFolder: config.migrationsFolder,
  });
}
