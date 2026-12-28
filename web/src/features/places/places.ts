import { MAIL_WEB_PATHS } from '../../app.paths';

/** The folders of every mailbox that have a page of their own. */
export const FIXED_FOLDERS = ['archive', 'drafts', 'scheduled', 'spam', 'trash'] as const;

export type FixedFolder = (typeof FIXED_FOLDERS)[number];

/** The four words at the top of the app. */
export const TOP_PLACES = ['inbox', 'starred', 'sent', 'folders'] as const;

export type TopPlace = (typeof TOP_PLACES)[number];

/** What a list shows. */
export type Place =
  | { id: 'inbox' | 'starred' | 'sent' | 'search' | FixedFolder }
  /** A folder of the person's, by its path (`Work/Invoices`). */
  | { id: 'folder'; path: string };

const BY_PATH = new Map<string, Place['id']>(
  (['inbox', 'starred', 'sent', 'search', ...FIXED_FOLDERS] as const).map((id) => [
    MAIL_WEB_PATHS[id],
    id,
  ]),
);

const FOLDER_PREFIX = `${MAIL_WEB_PATHS.folders}/`;

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** The list an address shows; `undefined` for an address that shows none. */
export function placeOfPath(pathname: string): Place | undefined {
  const id = BY_PATH.get(pathname);
  if (id && id !== 'folder') return { id };
  if (!pathname.startsWith(FOLDER_PREFIX)) return undefined;
  const path = pathname
    .slice(FOLDER_PREFIX.length)
    .split('/')
    .filter(Boolean)
    .map(decoded)
    .join('/');
  return path ? { id: 'folder', path } : undefined;
}

export function pathOfPlace(place: Place): string {
  if (place.id !== 'folder') return MAIL_WEB_PATHS[place.id];
  return FOLDER_PREFIX + place.path.split('/').map(encodeURIComponent).join('/');
}

/** The word lit at the top for a place. */
export function topPlaceOf(place: Place): TopPlace | undefined {
  if (place.id === 'inbox' || place.id === 'starred' || place.id === 'sent') return place.id;
  return place.id === 'search' ? undefined : 'folders';
}
