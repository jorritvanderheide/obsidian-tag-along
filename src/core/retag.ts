import { isTagOrChild } from './tags';

/**
 * A change to the tags of one note. `replace` maps a tag (lower-case, without `#`) to what it
 * becomes, wherever it is written; `add` holds tags to add to the `tags` property; `remove` holds
 * tags (lower-case, without `#`) to take out of the property and delete from the body.
 */
export interface TagChange {
	replace: Map<string, string>;
	add: string[];
	remove: Set<string>;
}

/** A tag in the body of a note, with `#`, and where it is in the note's text. */
export interface InlineTag {
	tag: string;
	start: number;
	end: number;
}

// Tag rules, the way Obsidian reads them: no spaces or punctuation, and not only digits.
const NOT_IN_TAG = /[\s#,.:;!?"'()[\]{}<>|\\^*&%$@~=+`]/;

function stripHash(tag: string): string {
	return tag.startsWith('#') ? tag.slice(1) : tag;
}

function key(tag: string): string {
	return stripHash(tag).toLowerCase();
}

/**
 * `tag` with its leading levels `from` swapped for `to`, keeping the spelling of the levels below,
 * or undefined when `tag` isn't `from` or below it. Compares level by level, ignoring case.
 */
export function swapPrefix(tag: string, from: string, to: string): string | undefined {
	const levels = stripHash(tag).split('/');
	const fromLevels = stripHash(from).split('/');
	if (levels.length < fromLevels.length) return undefined;
	for (let i = 0; i < fromLevels.length; i++) {
		if (levels[i]?.toLowerCase() !== fromLevels[i]?.toLowerCase()) return undefined;
	}
	return [stripHash(to), ...levels.slice(fromLevels.length)].join('/');
}

export function isEmptyChange(change: TagChange): boolean {
	return change.replace.size === 0 && change.add.length === 0 && change.remove.size === 0;
}

/**
 * Moves a note out of the folder it sits in by `from` (the tags that put it there) into `to`.
 * Tags at or below `from` get `to` in its place, keeping their lower levels. A parent of `from` that
 * no other tag of the note needs moves too, or the note would show up in the source tree again.
 * A note with no tag in the source folder, such as an untagged one, just gets `to`.
 */
export function planMove(tags: string[], from: string[], to: string): TagChange {
	const target = stripHash(to);
	const sources = from.map(key).filter((source) => source !== key(target));
	if (from.length > 0 && sources.length === 0) return noChange();

	const replace = new Map<string, string>();
	for (const tag of tags) {
		for (const source of sources) {
			const swapped = swapPrefix(tag, source, target);
			if (swapped === undefined) continue;
			if (swapped !== stripHash(tag)) replace.set(key(tag), swapped);
			break;
		}
	}
	if (replace.size === 0) return planCopy(tags, target);

	// Parents of the source folder, deepest first, so a deeper one that stays keeps its parents.
	const parents = unique(tags.map(key))
		.filter((tag) => !replace.has(tag) && sources.some((source) => source !== tag && isTagOrChild(source, tag)))
		.sort((a, b) => b.split('/').length - a.split('/').length);
	for (const parent of parents) {
		const others = tags
			.map(key)
			.filter((tag) => tag !== parent)
			.map((tag) => key(replace.get(tag) ?? tag));
		if (!others.some((tag) => isTagOrChild(tag, parent))) replace.set(parent, target);
	}
	return { replace, add: [], remove: new Set() };
}

/** Adds `to` to a note, unless it already has it or a tag below it. */
export function planCopy(tags: string[], to: string): TagChange {
	const target = stripHash(to);
	const has = tags.some((tag) => isTagOrChild(key(tag), target.toLowerCase()));
	return { replace: new Map(), add: has ? [] : [target], remove: new Set() };
}

/** Renames the tag `from` to `to`, and every tag below it with it. */
export function planRename(tags: string[], from: string, to: string): TagChange {
	const replace = new Map<string, string>();
	for (const tag of tags) {
		const swapped = swapPrefix(tag, from, to);
		if (swapped !== undefined && swapped !== stripHash(tag)) replace.set(key(tag), swapped);
	}
	return { replace, add: [], remove: new Set() };
}

/**
 * The tag of a new folder inside the folder of `parent` (undefined at the top of the tree):
 * `untitled`, or `untitled-2` and up when `taken` says the name is in use.
 */
export function newFolderTag(parent: string | undefined, taken: (tag: string) => boolean): string {
	const prefix = parent === undefined ? '' : stripHash(parent) + '/';
	for (let n = 1; ; n++) {
		const tag = prefix + (n === 1 ? 'untitled' : `untitled-${n}`);
		if (!taken(tag)) return tag;
	}
}

/**
 * The tag of a copy of the folder of `tag`, like Make a copy in the file explorer: `-1` added to its
 * last level, or `-2` and up when `taken` says the name is in use.
 */
export function copiedTag(tag: string, taken: (tag: string) => boolean): string {
	const base = stripHash(tag);
	for (let n = 1; ; n++) {
		const copy = `${base}-${n}`;
		if (!taken(copy)) return copy;
	}
}

/**
 * The tag of the folder of `from` after it moves into the folder of `target` (undefined: the top of
 * the tree): its last level under `target`. Undefined when that is no move, or `target` is the folder
 * itself or a folder inside it.
 */
export function movedTag(from: string, target: string | undefined): string | undefined {
	const source = stripHash(from);
	if (target !== undefined && isTagOrChild(key(target), source.toLowerCase())) return undefined;
	const name = source.split('/').pop() ?? source;
	const moved = target === undefined ? name : `${stripHash(target)}/${name}`;
	return moved.toLowerCase() === source.toLowerCase() ? undefined : moved;
}

/** Copies the tag `from` to `to` in a note: every tag at or below `from` gets its copy below `to` too. */
export function planAddCopies(tags: string[], from: string, to: string): TagChange {
	const add: string[] = [];
	for (const tag of tags) {
		const copy = swapPrefix(tag, from, to);
		if (copy !== undefined && !add.some((added) => added.toLowerCase() === copy.toLowerCase())) add.push(copy);
	}
	return { replace: new Map(), add, remove: new Set() };
}

/** What a deleted tag becomes, so the notes that had it can still be found. */
export const DELETED_TAG = 'deleted-tag';

/**
 * Deletes the tags `deleted` and every tag below them: they become `DELETED_TAG`. Deleting
 * `DELETED_TAG` itself removes it.
 */
export function planDelete(tags: string[], deleted: string[]): TagChange {
	const targets = deleted.map(key);
	const replace = new Map<string, string>();
	const remove = new Set<string>();
	for (const tag of unique(tags.map(key))) {
		if (!targets.some((target) => isTagOrChild(tag, target))) continue;
		if (isTagOrChild(tag, DELETED_TAG)) remove.add(tag);
		else replace.set(tag, DELETED_TAG);
	}
	return { replace, add: [], remove };
}

/**
 * Takes a note out of the folder it sits in by `from` (the tags that put it there): those tags and
 * every tag below them are removed. A parent of `from` that no other tag of the note needs goes too,
 * or the note would show up in the parent folder.
 */
export function planRemove(tags: string[], from: string[]): TagChange {
	const sources = from.map(key);
	const keys = unique(tags.map(key));
	const remove = new Set(keys.filter((tag) => sources.some((source) => isTagOrChild(tag, source))));
	if (remove.size === 0) return noChange();
	// Parents of the source folder, deepest first, so a deeper one that stays keeps its parents.
	const parents = keys
		.filter((tag) => !remove.has(tag) && sources.some((source) => source !== tag && isTagOrChild(source, tag)))
		.sort((a, b) => b.split('/').length - a.split('/').length);
	for (const parent of parents) {
		const needed = keys.some((tag) => tag !== parent && !remove.has(tag) && isTagOrChild(tag, parent));
		if (!needed) remove.add(parent);
	}
	return { replace: new Map(), add: [], remove };
}

function noChange(): TagChange {
	return { replace: new Map(), add: [], remove: new Set() };
}

/** The `tags` property as a list of tags without `#`: Obsidian takes a list, or a string split by commas or spaces. */
export function readTagList(value: unknown): string[] {
	const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : [];
	return items
		.filter((item): item is string => typeof item === 'string')
		.map((item) => stripHash(item.trim()))
		.filter((item) => item !== '');
}

/**
 * The `tags` property after a change: tags swapped, new ones added at the end, and duplicates
 * (ignoring case) dropped, keeping the first. Undefined when the change doesn't touch the list.
 */
export function applyToList(list: string[], change: TagChange): string[] | undefined {
	const next: string[] = [];
	const kept = list.filter((item) => !change.remove.has(key(item)));
	for (const tag of [...kept.map((item) => change.replace.get(key(item)) ?? stripHash(item)), ...change.add]) {
		if (next.some((kept) => kept.toLowerCase() === tag.toLowerCase())) continue;
		next.push(tag);
	}
	const changed = next.length !== list.length || next.some((tag, i) => tag !== list[i]);
	return changed ? next : undefined;
}

/**
 * Rewrites the tags in a note's body that the change swaps, at the offsets Obsidian found them. A
 * removed tag is deleted, see `deleteTag`.
 * A tag whose text at those offsets is no longer the same is left alone, as the note changed in
 * the meantime. Works from the end of the note, so earlier offsets stay right.
 */
export function applyToBody(content: string, inline: InlineTag[], change: TagChange): string {
	let result = content;
	for (const item of [...inline].sort((a, b) => b.start - a.start)) {
		const swapped = change.replace.get(key(item.tag));
		const removed = change.remove.has(key(item.tag));
		if ((swapped === undefined && !removed) || result.slice(item.start, item.end) !== item.tag) continue;
		result = removed
			? deleteTag(result, item.start, item.end)
			: result.slice(0, item.start) + '#' + (swapped ?? '') + result.slice(item.end);
	}
	return result;
}

function isSpace(char: string | undefined): boolean {
	return char === ' ' || char === '\t';
}

/**
 * `text` without the tag at `start`..`end`, tidied so no gap is left: a line that held nothing else
 * goes with its line break; otherwise the spaces before the tag go when the tag ended the line or
 * was followed by a space or punctuation, or the spaces after it go when it started the line.
 * Only touches text from the tag's line, so offsets of tags earlier in the text stay right.
 */
function deleteTag(text: string, start: number, end: number): string {
	const lineStart = text.lastIndexOf('\n', start - 1) + 1;
	const newline = text.indexOf('\n', end);
	const lineEnd = newline === -1 ? text.length : newline;
	if (text.slice(lineStart, start).trim() === '' && text.slice(end, lineEnd).trim() === '') {
		if (newline !== -1) return text.slice(0, lineStart) + text.slice(newline + 1);
		if (lineStart === 0) return '';
		// The last line: take the line break before it, \r\n or \n.
		const cut = text[lineStart - 2] === '\r' ? lineStart - 2 : lineStart - 1;
		return text.slice(0, cut);
	}
	const next = text[end];
	if (isSpace(text[start - 1]) && (next === undefined || /[\s.,;:!?)\]]/.test(next))) {
		let from = start;
		while (from > lineStart && isSpace(text[from - 1])) from--;
		return text.slice(0, from) + text.slice(end);
	}
	let to = end;
	if (start === lineStart) while (isSpace(text[to])) to++;
	return text.slice(0, start) + text.slice(to);
}

/**
 * The tags, as written in a note, that put it in the folder shown as `folderTag`: for each of its
 * tags shown at or below the folder, the levels of that tag down to the folder's level. A folder
 * moved to the top level drops leading levels, so its lower levels line up with the written tag.
 */
export function sourcePrefixes(
	tags: string[],
	folderTag: string,
	shownTag: (tag: string) => string | undefined,
): string[] {
	const folder = folderTag.toLowerCase();
	const folderDepth = folder.split('/').length;
	const prefixes: string[] = [];
	for (const tag of tags) {
		const shown = shownTag(tag);
		if (shown === undefined || !isTagOrChild(shown, folder)) continue;
		const levels = stripHash(tag).split('/');
		const keep = levels.length - (shown.split('/').length - folderDepth);
		if (keep <= 0) continue;
		const prefix = levels.slice(0, keep).join('/');
		if (!prefixes.some((p) => p.toLowerCase() === prefix.toLowerCase())) prefixes.push(prefix);
	}
	return prefixes;
}

/**
 * The tag a folder gets when it is renamed to `label`. `oldTag` is the tag of its deepest level,
 * and `levels` the number of levels its name shows (more than one for a compacted folder). Undefined
 * when `label` isn't a valid tag.
 */
export function renamedTag(oldTag: string, levels: number, label: string): string | undefined {
	const name = stripHash(label.trim()).replace(/^\/+|\/+$/g, '');
	if (name === '' || NOT_IN_TAG.test(name) || /^\d+$/.test(name.replace(/\//g, ''))) return undefined;
	if (name.split('/').some((level) => level === '')) return undefined;
	const parent = stripHash(oldTag).split('/').slice(0, -levels);
	return [...parent, name].join('/');
}

/**
 * The key of an open folder after the tag `from` was renamed to `to`, both as shown in the tree.
 * Each level of a key is a tag; filter folders are a top-level tag after a `~`.
 */
export function renameFolderKey(folderKey: string, from: string, to: string): string {
	return folderKey
		.split('\n')
		.map((level) => {
			const filter = level.startsWith('~');
			const tag = filter ? level.slice(1) : level;
			const swapped = tag === '' ? undefined : swapPrefix(tag, from, to);
			return swapped === undefined ? level : (filter ? '~' : '') + swapped.toLowerCase();
		})
		.join('\n');
}

function unique(values: string[]): string[] {
	return [...new Set(values)];
}
