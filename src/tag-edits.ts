import { type App, getAllTags, Notice, type TFile } from 'obsidian';
import {
	type InlineTag,
	isEmptyChange,
	planAddCopies,
	planCopy,
	planDelete,
	planMove,
	planRemove,
	planRename,
	readTagList,
	type TagChange,
} from './core/retag';
import { applyChange, type TagFormat } from './core/tag-format';
import { isTagOrChild, normalizeTag } from './core/tags';
import type { FileEdit } from './undo';

/** A note to move, and the tags that put it in the folder it is moved out of (none for an untagged note). */
export interface NoteMove {
	file: TFile;
	from: string[];
}

/**
 * Changes the tags of one note, in the `tags` property and in its body, in one write. New tags go
 * where `format` says. Returns the note's text before and after, or undefined when nothing changed.
 * The offsets of the tags in the body come from Obsidian's cache; a tag no longer at its offset is
 * left alone.
 */
async function changeTags(
	app: App,
	file: TFile,
	format: TagFormat,
	plan: (tags: string[]) => TagChange,
): Promise<FileEdit | undefined> {
	const cache = app.metadataCache.getFileCache(file);
	const property = readTagList(cache?.frontmatter?.tags);
	const inline: InlineTag[] = (cache?.tags ?? []).map((t) => ({
		tag: t.tag,
		start: t.position.start.offset,
		end: t.position.end.offset,
	}));
	const change = plan([...property, ...inline.map((t) => t.tag)]);
	if (isEmptyChange(change)) return undefined;
	const edits: FileEdit[] = [];
	await app.vault.process(file, (content) => {
		const next = applyChange(content, inline, change, format);
		if (next !== content) edits.push({ path: file.path, before: content, after: next });
		return next;
	});
	return edits[0];
}

/** Runs each note's edit in turn, reports how it went, and returns the edits, for undo. */
async function editEach<T extends { path: string }>(
	items: { file: T; run: () => Promise<FileEdit | undefined> }[],
	done: (count: number) => string,
): Promise<FileEdit[]> {
	const edits: FileEdit[] = [];
	const failed: string[] = [];
	for (const { file, run } of items) {
		try {
			const edit = await run();
			if (edit) edits.push(edit);
		} catch (error) {
			console.error(`Tag Along: couldn't change the tags of ${file.path}`, error);
			failed.push(file.path);
		}
	}
	if (failed.length > 0) new Notice(`Couldn't change ${notesText(failed.length)}. See the console.`);
	else if (edits.length > 0) new Notice(done(edits.length));
	return edits;
}

/** Moves notes from the folder they were in into the folder of `to`: their tag there is swapped for `to`. */
export function moveNotes(app: App, format: TagFormat, moves: NoteMove[], to: string): Promise<FileEdit[]> {
	return editEach(
		moves.map(({ file, from }) => ({ file, run: () => changeTags(app, file, format, (tags) => planMove(tags, from, to)) })),
		(count) => `Moved ${notesText(count)} to #${to}`,
	);
}

/** Takes notes out of the folder they were in, to the top of the tree: their tags there are removed. */
export function removeFromFolders(app: App, format: TagFormat, moves: NoteMove[]): Promise<FileEdit[]> {
	return editEach(
		moves.map(({ file, from }) => ({ file, run: () => changeTags(app, file, format, (tags) => planRemove(tags, from)) })),
		(count) => `Moved ${notesText(count)} out of their folder`,
	);
}

/** Copies notes into the folder of `to`: they get the tag `to` and keep the tags they had. */
export function copyNotes(app: App, format: TagFormat, files: TFile[], to: string): Promise<FileEdit[]> {
	return editEach(
		files.map((file) => ({ file, run: () => changeTags(app, file, format, (tags) => planCopy(tags, to)) })),
		(count) => `Added #${to} to ${notesText(count)}`,
	);
}

/** The Markdown notes in the whole vault with the tag `tag` or a tag below it. */
export function notesWithTag(app: App, tag: string): TFile[] {
	const wanted = normalizeTag(tag);
	return app.vault.getMarkdownFiles().filter((file) => {
		const cache = app.metadataCache.getFileCache(file);
		return (cache ? (getAllTags(cache) ?? []) : []).some((t) => isTagOrChild(normalizeTag(t), wanted));
	});
}

/** Renames the tag `from` to `to`, with every tag below it, in every note in the vault. */
export function renameTagInNotes(app: App, format: TagFormat, from: string, to: string): Promise<FileEdit[]> {
	return editEach(
		notesWithTag(app, from).map((file) => ({ file, run: () => changeTags(app, file, format, (tags) => planRename(tags, from, to)) })),
		(count) => `Renamed #${from} to #${to}`,
	);
}

/**
 * Whether some note has a tag at or below `to` that isn't at or below `from`: renaming `from` to
 * `to` would then merge two tags.
 */
export function wouldMerge(app: App, from: string, to: string): boolean {
	const source = normalizeTag(from);
	return notesWithTag(app, to).some((file) => {
		const cache = app.metadataCache.getFileCache(file);
		return (cache ? (getAllTags(cache) ?? []) : []).some((t) => {
			const tag = normalizeTag(t);
			return isTagOrChild(tag, normalizeTag(to)) && !isTagOrChild(tag, source);
		});
	});
}

/** Deletes the tags `tags`, with every tag below them, in every note in the vault: they become `#deleted-tag`. */
export function deleteTagsInNotes(app: App, format: TagFormat, tags: string[]): Promise<FileEdit[]> {
	const files = new Set(tags.flatMap((tag) => notesWithTag(app, tag)));
	return editEach(
		[...files].map((file) => ({ file, run: () => changeTags(app, file, format, (t) => planDelete(t, tags)) })),
		() => `Deleted ${tags.map((tag) => `#${tag}`).join(', ')}`,
	);
}

export function notesText(count: number): string {
	return count === 1 ? '1 note' : `${count} notes`;
}

/** Copies the tag `from` to `to`, with every tag below it, in every note in the vault: the notes keep `from` too. */
export function copyTagInNotes(app: App, format: TagFormat, from: string, to: string): Promise<FileEdit[]> {
	return editEach(
		notesWithTag(app, from).map((file) => ({ file, run: () => changeTags(app, file, format, (tags) => planAddCopies(tags, from, to)) })),
		(count) => `Copied #${from} to #${to} in ${notesText(count)}`,
	);
}

/** Every tag in the vault's Markdown notes, as written, without `#`. */
export function tagsInVault(app: App): string[] {
	return app.vault.getMarkdownFiles().flatMap((file) => {
		const cache = app.metadataCache.getFileCache(file);
		return (cache ? (getAllTags(cache) ?? []) : []).map((tag) => tag.replace(/^#/, ''));
	});
}
