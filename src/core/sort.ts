import type { NoteEntry } from './tags';

export const NOTE_SORTS = ['name-asc', 'name-desc', 'modified-desc', 'modified-asc', 'created-desc', 'created-asc'] as const;
export type NoteSort = (typeof NOTE_SORTS)[number];

export const FOLDER_SORTS = ['name-asc', 'name-desc', 'count-desc', 'count-asc', 'modified-desc'] as const;
export type FolderSort = (typeof FOLDER_SORTS)[number];

/** True when notes or folders are ordered by a date, so a note's dates changing can move it. */
export function sortsByDate(noteSort: NoteSort, folderSort: FolderSort): boolean {
	return !noteSort.startsWith('name') || folderSort === 'modified-desc';
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const byName = (a: string, b: string) => collator.compare(a, b);

/** Orders notes. Notes with the same date are ordered by name. */
export function compareNotes(sort: NoteSort): (a: NoteEntry, b: NoteEntry) => number {
	const name = (a: NoteEntry, b: NoteEntry) => byName(a.name, b.name) || byName(a.path, b.path);
	switch (sort) {
		case 'name-asc':
			return name;
		case 'name-desc':
			return (a, b) => name(b, a);
		case 'modified-desc':
			return (a, b) => b.mtime - a.mtime || name(a, b);
		case 'modified-asc':
			return (a, b) => a.mtime - b.mtime || name(a, b);
		case 'created-desc':
			return (a, b) => b.ctime - a.ctime || name(a, b);
		case 'created-asc':
			return (a, b) => a.ctime - b.ctime || name(a, b);
	}
}

/** What folders are ordered by: `mtime` is the modified time of the newest note in the folder. */
export interface FolderSortKey {
	label: string;
	count: number;
	mtime: number;
}

/**
 * Orders folders by name, by how many notes they hold, or by their most recently modified note.
 * Folders that tie are ordered by name.
 */
export function compareFolders(sort: FolderSort): (a: FolderSortKey, b: FolderSortKey) => number {
	switch (sort) {
		case 'name-asc':
			return (a, b) => byName(a.label, b.label);
		case 'name-desc':
			return (a, b) => byName(b.label, a.label);
		case 'count-desc':
			return (a, b) => b.count - a.count || byName(a.label, b.label);
		case 'count-asc':
			return (a, b) => a.count - b.count || byName(a.label, b.label);
		case 'modified-desc':
			return (a, b) => b.mtime - a.mtime || byName(a.label, b.label);
	}
}
