import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SAFE_KEY = /^[a-z0-9-]+$/i;

/**
 * The bytes of the messages the app keeps (and of those it delivers), one file each in the data
 * folder: what the database lists, the store holds. A write lands whole or not at all.
 */
export interface MessageStore {
  write(key: string, raw: Uint8Array): Promise<void>;
  read(key: string): Promise<Buffer>;
  /** Deleting what is already gone succeeds. */
  delete(key: string): Promise<void>;
}

export function createMessageStore(root: string): MessageStore {
  function pathOf(key: string) {
    if (!SAFE_KEY.test(key)) throw new Error(`Not a store key: ${key}`);
    return join(root, key.slice(0, 2), `${key}.eml`);
  }

  return {
    async write(key, raw) {
      const path = pathOf(key);
      await mkdir(join(path, '..'), { recursive: true });
      const partial = `${path}.${randomUUID()}.partial`;
      await writeFile(partial, raw);
      await rename(partial, path);
    },
    read: (key) => readFile(pathOf(key)),
    delete: (key) => rm(pathOf(key), { force: true }),
  };
}

/** A store in memory (tests). */
export function createMemoryMessageStore(): MessageStore & { keys(): string[] } {
  const files = new Map<string, Buffer>();
  return {
    async write(key, raw) {
      files.set(key, Buffer.from(raw));
    },
    async read(key) {
      const raw = files.get(key);
      if (!raw) throw Object.assign(new Error(`No message ${key}`), { code: 'ENOENT' });
      return raw;
    },
    async delete(key) {
      files.delete(key);
    },
    keys: () => [...files.keys()],
  };
}
