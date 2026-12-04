/** The items from `from` to `to`, inclusive and in list order, like Shift-click in a file list. */
export function rangeBetween<T>(items: readonly T[], from: T | undefined, to: T): T[] {
	const end = items.indexOf(to);
	const start = from === undefined ? -1 : items.indexOf(from);
	if (end === -1) return [];
	if (start === -1) return [to];
	return items.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/**
 * The notes a drag, cut or copy from the row of note `path` in folder `source` takes, by path with
 * the folder each comes from: every selected note when the row is one of several selected, otherwise
 * just the row. The row's own note comes from the row's folder, as a note can show in several.
 */
export function pickedNotes<S>(selected: ReadonlyMap<string, S>, path: string, source: S): [string, S][] {
	if (selected.size < 2 || !selected.has(path)) return [[path, source]];
	return [...selected].map(([selectedPath, from]) => [selectedPath, selectedPath === path ? source : from]);
}

/** Notes moved into `target` that are selected now count as selected there, so a next move starts from it. */
export function afterMove<S>(selected: Map<string, S>, paths: readonly string[], target: S): void {
	for (const path of paths) {
		if (selected.has(path)) selected.set(path, target);
	}
}

/** A cut note, and the key of the folder it was cut from: empty at the top of the tree. */
export interface CutNote {
	path: string;
	from: string;
}

/**
 * Whether the row of note `path` in the folder with key `folderKey` shows as cut. A note can show in
 * several folders, and only the row in the folder it was cut from is the one that moves.
 */
export function isCutRow(cut: readonly CutNote[], path: string, folderKey: string): boolean {
	return cut.some((note) => note.path === path && note.from === folderKey);
}
