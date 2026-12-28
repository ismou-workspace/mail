import type { MailFolder, MailFolderRole } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import { folderAt, folderPathOf } from './folder-paths';
import type { MailBackend } from './mail-backend';

/** Folders emails stay in: a draft until it is sent, what was sent. Nothing moves in or out. */
const FIXED_ROLES: readonly MailFolderRole[] = ['drafts', 'sent'];

/**
 * What a mailbox's caller may move: drafts and sent emails stay in their folder (nothing moves
 * out of it, nor into it); they may be trashed, and restored there. The app's own flows (a draft
 * sent, filed in Sent) go to the backends directly, past these rules.
 */
export function fixedFolderRules(backend: MailBackend) {
  let folders: Promise<MailFolder[]> | undefined;
  const roleOf = async (folder: string) => {
    folders ??= backend.folders();
    const list = await folders;
    const path = folderPathOf(folder);
    const found =
      path === undefined
        ? list.find((item) => item.id === folder || item.role === folder)
        : folderAt(list, path);
    return found?.role ?? null;
  };
  const isFixed = (role: MailFolderRole | null) => role !== null && FIXED_ROLES.includes(role);

  /** Where an email lies, as it bears on these rules. */
  async function stateOf(emailId: string) {
    const view = await backend.read(emailId);
    if (!view) throw new HTTPException(404, { message: 'No such email.' });
    const roles = await Promise.all(view.data.folders.map(roleOf));
    return { draft: view.data.draft || roles.includes('drafts'), fixed: roles.some(isFixed) };
  }

  return {
    async move(emailId: string, folder: string) {
      if (isFixed(await roleOf(folder))) {
        throw new HTTPException(400, { message: 'Nothing moves into Drafts or Sent.' });
      }
      const state = await stateOf(emailId);
      if (state.draft || state.fixed) {
        throw new HTTPException(400, { message: 'Drafts and sent emails stay in their folder.' });
      }
    },
  };
}
