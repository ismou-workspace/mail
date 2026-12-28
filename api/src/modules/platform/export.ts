import type { MailPreferences } from '@ismou-workspace/mail-contracts/api';
import type { ExportFile, Logger } from '@ismou-workspace/server-kit';
import type { MailboxRow, MailboxService } from '../mailboxes/mailbox.service';
import type { PreferencesService } from '../preferences/preferences.service';
import type { Backends } from '../providers/backends';
import { folderPath } from '../providers/folder-paths';
import type { EmailEntry } from '../providers/mail-backend';

export interface ExportOptions {
  mailboxes: MailboxService;
  backends: Backends;
  preferences: PreferencesService;
  logger?: Logger;
  now?: () => Date;
}

/** Long enough to tell emails apart, short enough for any file system. */
const NAME_MAX = 120;

/** A file or folder name anything can hold. */
function safe(name: string): string {
  const cleaned = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what goes
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .trim()
    .slice(0, NAME_MAX);
  return cleaned === '' || /^\.+$/.test(cleaned) ? '_' : cleaned;
}

/** `name`, or `name (2)`… when the folder already holds one. */
function unique(taken: Set<string>, folder: string, name: string, extension: string): string {
  for (let index = 1; ; index += 1) {
    const path = `${folder}/${name}${index > 1 ? ` (${index})` : ''}${extension}`;
    if (!taken.has(path.toLowerCase())) {
      taken.add(path.toLowerCase());
      return path;
    }
  }
}

const textFile = (path: string, text: string, modifiedAt: Date): ExportFile => {
  const content = new TextEncoder().encode(text);
  return { path, modifiedAt, size: content.byteLength, content };
};

/**
 * An account's mail as files: per mailbox a folder of its address, per folder a folder of its
 * name, one `.eml` per email; a linked mailbox's read from its server, one folder at a time.
 * What a server wouldn't give is named in `INCOMPLETE.txt`.
 */
export function createExport({
  mailboxes,
  backends,
  preferences,
  logger,
  now = () => new Date(),
}: ExportOptions) {
  async function* exportMailbox(row: MailboxRow, taken: Set<string>): AsyncGenerator<ExportFile> {
    const root = safe(row.address);
    const backend = backends.of(row);
    const missing: string[] = [];
    const failed = (error: unknown, folder: string) => {
      missing.push(folder);
      logger?.warn({ err: error, mailboxId: row.id }, 'A folder could not be exported');
    };
    const folders = await backend.folders().catch((error: unknown) => {
      failed(error, '*');
      return [];
    });
    for (const folder of folders) {
      const path = folderPath(folder, folders);
      const directory = [root, ...path.split('/').map(safe)].join('/');
      try {
        const entries: EmailEntry[] = await backend.entries(folder.id);
        for (const entry of entries) {
          const content = await backend.raw(entry.id);
          if (!content) continue;
          const day = entry.date.toISOString().slice(0, 10);
          yield {
            path: unique(taken, directory, safe(`${day} ${entry.subject}`), '.eml'),
            modifiedAt: entry.date,
            size: content.byteLength,
            content,
          };
        }
      } catch (error) {
        failed(error, path);
      }
    }
    if (missing.length > 0) {
      yield textFile(
        `${root}/INCOMPLETE.txt`,
        `These folders could not be read from the mail server:\n${missing.join('\n')}\n`,
        now(),
      );
    }
  }

  return async function* exportAccount(accountId: string): AsyncGenerator<ExportFile> {
    const taken = new Set<string>();
    for (const row of mailboxes.owned(accountId)) yield* exportMailbox(row, taken);
    const kept: MailPreferences = preferences.get(accountId);
    yield textFile('preferences.json', `${JSON.stringify(kept, null, 2)}\n`, now());
  };
}
