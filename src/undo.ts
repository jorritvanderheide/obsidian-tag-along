import { type App, type TFile } from 'obsidian';
import { reappliedText, restoredText, sameBytes, type TextEdit } from './core/history';
import type { SettingsUndo } from './settings';

/** A note whose text Tag Along changed. */
export interface FileEdit extends TextEdit {
	path: string;
}

/** A note deleted from the tree, kept in memory so it can come back as it was. */
export interface DeletedFile {
	path: string;
	data: ArrayBuffer;
	ctime: number;
	mtime: number;
}

/** A note Tag Along created, with the text it was created with. */
export interface CreatedFile {
	path: string;
	content: string;
}

/** A note Tag Along renamed. */
export interface MovedFile {
	from: string;
	to: string;
}

/** One action in the tree, and everything needed to take it back. */
export interface UndoStep {
	/** What the action did, as in "Moved 2 notes to #dev". */
	label: string;
	created: CreatedFile[];
	moved: MovedFile[];
	edits: FileEdit[];
	deleted: DeletedFile[];
	settings?: SettingsUndo;
}

export function undoStep(label: string, parts: Partial<Omit<UndoStep, 'label'>>): UndoStep {
	return { label, created: [], moved: [], edits: [], deleted: [], ...parts };
}

export function isEmptyStep(step: UndoStep): boolean {
	return (
		step.created.length + step.moved.length + step.edits.length + step.deleted.length === 0 &&
		step.settings === undefined
	);
}

/**
 * Deletes notes the way the core file explorer does: Obsidian asks for each, following the user's
 * settings, and moves it to the trash they chose. Returns the notes that were deleted, as they
 * were, so undo can bring them back.
 */
export async function deleteNotes(app: App, files: TFile[]): Promise<DeletedFile[]> {
	const deleted: DeletedFile[] = [];
	for (const file of files) {
		if (!app.vault.getFileByPath(file.path)) continue;
		const kept: DeletedFile = {
			path: file.path,
			data: await app.vault.readBinary(file),
			ctime: file.stat.ctime,
			mtime: file.stat.mtime,
		};
		const confirmed = await app.fileManager.promptForDeletion(file);
		if (confirmed || !app.vault.getFileByPath(file.path)) deleted.push(kept);
	}
	return deleted;
}

type Attempt = (path: string, action: () => Promise<string | undefined>) => Promise<void>;

/** Runs actions on files, collecting what went wrong instead of stopping at the first problem. */
function problemCollector(verb: string): { attempt: Attempt; problems: string[] } {
	const problems: string[] = [];
	const attempt: Attempt = async (path, action) => {
		try {
			const problem = await action();
			if (problem) problems.push(`${path}: ${problem}`);
		} catch (error) {
			console.error(`Tag Along: couldn't ${verb} the change to ${path}`, error);
			problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
		}
	};
	return { attempt, problems };
}

/** Rewrites a note's text with `next`, unless `next` says the note changed since. */
async function rewrite(
	app: App,
	edit: FileEdit,
	next: (current: string, edit: FileEdit) => string | undefined,
): Promise<string | undefined> {
	const file = app.vault.getFileByPath(edit.path);
	if (!file) return 'no longer there';
	const kept: string[] = [];
	await app.vault.process(file, (current) => {
		const text = next(current, edit);
		if (text === undefined) kept.push(current);
		return text ?? current;
	});
	return kept.length > 0 ? 'changed since, so it was kept' : undefined;
}

/**
 * Takes back one step, newest change first. A note that changed again since, or a path that is
 * taken now, is left alone, so nothing newer is lost. Returns what couldn't be undone.
 */
export async function runUndo(
	app: App,
	step: UndoStep,
	revertSettings: (undo: SettingsUndo) => Promise<void>,
): Promise<string[]> {
	const { attempt, problems } = problemCollector('undo');
	for (const created of step.created) {
		await attempt(created.path, async () => {
			const file = app.vault.getFileByPath(created.path);
			if (!file) return undefined;
			if ((await app.vault.read(file)) !== created.content) return 'changed since, so it was kept';
			await app.fileManager.trashFile(file);
			return undefined;
		});
	}
	for (const moved of [...step.moved].reverse()) {
		await attempt(moved.to, () => renameBack(app, moved.to, moved.from));
	}
	for (const edit of step.edits) await attempt(edit.path, () => rewrite(app, edit, restoredText));
	for (const deleted of step.deleted) {
		await attempt(deleted.path, async () => {
			if (app.vault.getAbstractFileByPath(deleted.path)) return 'a file with that name exists now';
			await createParents(app, deleted.path);
			await app.vault.createBinary(deleted.path, deleted.data, { ctime: deleted.ctime, mtime: deleted.mtime });
			return undefined;
		});
	}
	if (step.settings) await revertSettings(step.settings);
	return problems;
}

/**
 * Does an undone step again, in the order it was first done. Like undo, it leaves alone what changed
 * since. Notes it deletes again go to the trash the user chose, without asking a second time.
 * Returns what couldn't be redone.
 */
export async function runRedo(
	app: App,
	step: UndoStep,
	reapplySettings: (undo: SettingsUndo) => Promise<void>,
): Promise<string[]> {
	const { attempt, problems } = problemCollector('redo');
	for (const edit of step.edits) await attempt(edit.path, () => rewrite(app, edit, reappliedText));
	for (const moved of step.moved) {
		await attempt(moved.from, () => renameBack(app, moved.from, moved.to));
	}
	for (const created of step.created) {
		await attempt(created.path, async () => {
			if (app.vault.getAbstractFileByPath(created.path)) return 'a file with that name exists now';
			await createParents(app, created.path);
			await app.vault.create(created.path, created.content);
			return undefined;
		});
	}
	for (const deleted of step.deleted) {
		await attempt(deleted.path, async () => {
			const file = app.vault.getFileByPath(deleted.path);
			if (!file) return undefined;
			if (!sameBytes(await app.vault.readBinary(file), deleted.data)) return 'changed since, so it was kept';
			await app.fileManager.trashFile(file);
			return undefined;
		});
	}
	if (step.settings) await reapplySettings(step.settings);
	return problems;
}

/** Renames the note at `from` to `to`, when `to` is free. */
async function renameBack(app: App, from: string, to: string): Promise<string | undefined> {
	const file = app.vault.getFileByPath(from);
	if (!file) return 'no longer there';
	if (app.vault.getAbstractFileByPath(to)) return `${to} exists now`;
	await app.fileManager.renameFile(file, to);
	return undefined;
}

/** Creates the folders a path needs, as a deleted note's folder may be gone too. */
async function createParents(app: App, path: string): Promise<void> {
	const levels = path.split('/').slice(0, -1);
	for (let i = 1; i <= levels.length; i++) {
		const folder = levels.slice(0, i).join('/');
		if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
	}
}
