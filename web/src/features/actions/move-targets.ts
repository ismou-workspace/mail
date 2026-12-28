import { useCallback } from 'react';
import { useMessages } from '../../translations';
import type { EmailEntity } from '../emails/use-emails';
import { folderPath } from '../folders/folder-paths';
import { useEmailState } from './use-email-state';

export interface MoveTarget {
  /** A role or `name:<path>`. */
  folder: string;
  label: string;
}

/**
 * Where emails may be filed: the inbox and the archive, then the folders every one of their
 * mailboxes has, by name.
 */
export function useMoveTargets() {
  const t = useMessages();
  const { stateOf, foldersOf } = useEmailState();
  return useCallback(
    (emails: readonly EmailEntity[]): MoveTarget[] => {
      const states = emails.map((email) => ({ email, state: stateOf(email) }));
      const movable = states.filter(({ state }) => state.write && !state.fixed);
      if (movable.length === 0) return [];
      const fixed: MoveTarget[] = [];
      if (movable.some(({ state }) => !state.inbox)) {
        fixed.push({ folder: 'inbox', label: t.places.inbox });
      }
      if (movable.some(({ state }) => !state.archived)) {
        fixed.push({ folder: 'archive', label: t.places.archive });
      }
      // The person's own folders, by path, that every mailbox of these emails has.
      const lists = [...new Set(movable.map(({ state }) => state.mailbox))].map((mailbox) => {
        const all = foldersOf(mailbox);
        return all
          .filter((folder) => folder.role === null)
          .map((folder) => ({ id: folder.id, path: folderPath(folder, all) }));
      });
      const [first = [], ...others] = lists;
      const own = first
        .filter(({ path }) =>
          others.every((list) => list.some((one) => one.path.toLowerCase() === path.toLowerCase())),
        )
        // Not where they all are already.
        .filter(({ id }) => !movable.every(({ email }) => email.data.folders.includes(id)))
        .map(({ path }) => ({ folder: `name:${path}`, label: path.split('/').join(' / ') }))
        .sort((a, b) => a.label.localeCompare(b.label));
      return [...fixed, ...own];
    },
    [stateOf, foldersOf, t],
  );
}
