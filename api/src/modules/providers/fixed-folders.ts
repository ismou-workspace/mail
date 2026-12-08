import type { MailFolder, MailFolderRole } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type { MailBackend } from './mail-backend';

/** Folders messages stay in: a draft until it is sent, what was sent. Nothing moves in or out. */
const FIXED_ROLES: readonly MailFolderRole[] = ['drafts', 'sent'];

/**
 * What a mailbox's caller may do to its drafts and sent messages: they stay in their folder
 * (nothing moves out of it, nor into it), and a draft is deleted, never trashed. The app's own
 * flows (a draft sent, filed in Sent) go to the backends directly, past these rules.
 */
export function fixedFolderRules(backend: MailBackend) {
  let folders: Promise<MailFolder[]> | undefined;
  const roleOf = async (folder: string) => {
    folders ??= backend.folders();
    const found = (await folders).find((item) => item.id === folder || item.role === folder);
    return found?.role ?? null;
  };
  const isFixed = (role: MailFolderRole | null) => role !== null && FIXED_ROLES.includes(role);

  /** Where a message lies, as it bears on these rules. */
  async function stateOf(messageId: string) {
    const view = await backend.read(messageId);
    if (!view) throw new HTTPException(404, { message: 'No such message.' });
    const roles = await Promise.all(view.data.folders.map(roleOf));
    return { draft: view.data.draft || roles.includes('drafts'), fixed: roles.some(isFixed) };
  }

  return {
    async move(messageId: string, folder: string) {
      if (isFixed(await roleOf(folder))) {
        throw new HTTPException(400, { message: 'Nothing moves into Drafts or Sent.' });
      }
      const state = await stateOf(messageId);
      if (state.draft || state.fixed) {
        throw new HTTPException(400, { message: 'Drafts and sent messages stay in their folder.' });
      }
    },
    async trash(messageId: string) {
      if ((await stateOf(messageId)).draft) {
        throw new HTTPException(400, { message: 'A draft is deleted, not trashed.' });
      }
    },
  };
}
