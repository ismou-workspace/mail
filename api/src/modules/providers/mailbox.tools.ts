import type { ProviderCall, ToolContext, TypeProvider } from '@ismou-workspace/app-server';
import type { ProviderEntity, ToolResult } from '@ismou-workspace/contracts';
import { MailFolderToolSchema } from '@ismou-workspace/mail-contracts';
import { HTTPException } from 'hono/http-exception';
import type { MailChanges } from '../changes/mail-changes';
import type { MailboxRow } from '../mailboxes/mailbox.service';
import type { Backends } from './backends';
import { folderAt } from './folder-paths';
import { parseOrRefuse } from './provider-input';

export interface MailboxToolsOptions {
  reach: (call: ProviderCall, mailboxId: string) => MailboxRow;
  backends: Backends;
  toEntity: (row: MailboxRow, actorId: string) => Promise<ProviderEntity>;
  changes?: MailChanges;
}

/** The tools of `mail.mailbox`: its folders, named as a person names them. */
export function createMailboxTools({
  reach,
  backends,
  toEntity,
  changes,
}: MailboxToolsOptions): NonNullable<TypeProvider['tools']> {
  /** The mailbox acted on (`target: "entity"`: the platform checked there is one). */
  const targetOf = (call: ProviderCall, { entityId }: ToolContext) =>
    reach(call, entityId as string);

  return {
    async create_folder(call, tool): Promise<ToolResult> {
      const row = targetOf(call, tool);
      const { name } = parseOrRefuse(MailFolderToolSchema, tool.input);
      await backends.of(row).createFolder(name, null);
      changes?.mailbox(row);
      return {
        entity: await toEntity(row, call.actorId),
        undo: { tool: 'delete_folder', entity: row.id, input: { name } },
      };
    },

    async delete_folder(call, tool): Promise<ToolResult> {
      const row = targetOf(call, tool);
      const { name } = parseOrRefuse(MailFolderToolSchema, tool.input);
      const backend = backends.of(row);
      const folder = folderAt(await backend.folders(), name);
      if (!folder) throw new HTTPException(422, { message: `No folder is called ${name}.` });
      await backend.deleteFolder(folder.id);
      // Its emails went to the trash.
      changes?.emails(row, 'updated');
      return { entity: await toEntity(row, call.actorId) };
    },
  };
}
