/*
 * A folder's path from the top, its parents' names before its own, as `name:<path>` gives it:
 * folder names hold no slash, so a path is never ambiguous.
 */

interface PathedFolder {
  id: string;
  name: string;
  parentId: string | null;
}

/** The path a `name:<path>` folder gives; `undefined` for an id or a role. */
export const folderPathOf = (folder: string) =>
  folder.startsWith('name:') ? folder.slice('name:'.length) : undefined;

export function folderPath<Folder extends PathedFolder>(
  folder: Folder,
  folders: readonly Folder[],
): string {
  const parent = folders.find((candidate) => candidate.id === folder.parentId);
  return parent ? `${folderPath(parent, folders)}/${folder.name}` : folder.name;
}

/** The folder at this path, whatever the case. */
export function folderAt<Folder extends PathedFolder>(
  folders: readonly Folder[],
  path: string,
): Folder | undefined {
  const wanted = path.toLowerCase();
  return folders.find((folder) => folderPath(folder, folders).toLowerCase() === wanted);
}
