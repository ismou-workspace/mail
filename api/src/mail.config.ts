import { dirname, join, resolve } from 'node:path';
import {
  appUrlVariable,
  originVariable,
  parseEnvironment,
  portVariable,
  secretKeyVariable,
  webRootVariable,
} from '@ismou-workspace/server-kit';
import { z } from 'zod';

/** The port the server receives mail on by default: above 1024, the host maps 25 to it. */
export const DEFAULT_SMTP_PORT = 2525;

// Defaults are relative to this module, which resolves identically from `src/` and bundled `dist/`.
const MailEnvironmentSchema = z.object({
  PORT: portVariable(4700),
  /** Public URL of the app, as enrolled by the core: an origin, maybe with a base path. */
  PUBLIC_URL: appUrlVariable(),
  /** Origin of the core this app trusts. */
  CORE_URL: originVariable(),
  /** Where this server reaches the core directly (the core runs it, on the loopback interface). */
  CORE_INTERNAL_URL: originVariable().optional(),
  DATABASE_PATH: z.string().min(1).default('./data/mail.db'),
  /** Where the messages lie (one file each); by default, a folder beside the database. */
  MAIL_STORE_PATH: z.string().min(1).optional(),
  /**
   * The port the server receives mail on until an administrator sets one (the Docker image's
   * `EXPOSE`): installed by the marketplace, the app gets no variable and takes `2525`.
   */
  MAIL_SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(DEFAULT_SMTP_PORT),
  /** The key sealing passwords and keys; by default, a file beside the database. */
  SECRET_KEY: secretKeyVariable(),
  WEB_ROOT: webRootVariable(resolve(import.meta.dirname, '../../web/dist')),
  MIGRATIONS_FOLDER: z
    .string()
    .min(1)
    .default(resolve(import.meta.dirname, '../drizzle')),
});

export function loadMailConfig(environment = process.env) {
  const variables = parseEnvironment(MailEnvironmentSchema, environment);
  return {
    port: variables.PORT,
    publicUrl: variables.PUBLIC_URL,
    coreUrl: variables.CORE_URL,
    coreInternalUrl: variables.CORE_INTERNAL_URL,
    databasePath: variables.DATABASE_PATH,
    storePath: variables.MAIL_STORE_PATH ?? join(dirname(variables.DATABASE_PATH), 'store'),
    smtpPort: variables.MAIL_SMTP_PORT,
    secretKey: variables.SECRET_KEY,
    webRoot: variables.WEB_ROOT,
    migrationsFolder: variables.MIGRATIONS_FOLDER,
  };
}

export type MailConfig = ReturnType<typeof loadMailConfig>;
