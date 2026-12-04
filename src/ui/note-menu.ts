import type { App, TFile } from 'obsidian';
import { type UndoStep, undoStep } from '../undo';
import { EXPLORER_SOURCE, explorerMenu, redirectMoveItem } from './menu-bridge';

/** What the note menus do through the view. */
export interface NoteActions {
	/** Deletes notes after Obsidian asks, so undo can bring them back. */
	delete(files: TFile[]): void;
	remember(step: UndoStep): void;
	/** Moves the notes to another tag folder, in place of Obsidian's "Move file to...". */
	moveTo(): void;
}

/**
 * Shows the right-click menu of a note with the same items as the core file explorer. Other
 * plugins and core plugins add their items through the `file-menu` event, as they do there; only
 * "Move file to..." changes, to move the note between tag folders. `rename` edits the note's name
 * in the tree.
 */
export function showNoteMenu(evt: MouseEvent, app: App, file: TFile, rename: () => void, actions: NoteActions): void {
	const menu = explorerMenu();
	menu.addItem((item) =>
		item
			.setSection('open')
			.setTitle('Open in new tab')
			.setIcon('lucide-file-plus')
			.onClick(() => void app.workspace.getLeaf('tab').openFile(file)),
	);
	menu.addItem((item) =>
		item
			.setSection('open')
			.setTitle('Open to the right')
			.setIcon('lucide-separator-vertical')
			.onClick(() => void app.workspace.getLeaf('split').openFile(file)),
	);
	menu.addItem((item) =>
		item
			.setSection('action')
			.setTitle('Make a copy')
			.setIcon('lucide-files')
			.onClick(() => void makeCopy(app, file).then((step) => actions.remember(step))),
	);
	menu.addItem((item) => item.setSection('danger').setTitle('Rename...').setIcon('lucide-edit-3').onClick(rename));
	menu.addItem((item) =>
		item
			.setSection('danger')
			.setTitle('Delete')
			.setIcon('lucide-trash-2')
			.setWarning(true)
			.onClick(() => actions.delete([file])),
	);
	// Like the file explorer, which passes no leaf.
	app.workspace.trigger('file-menu', menu, file, EXPLORER_SOURCE, null);
	redirectMoveItem(menu, () => actions.moveTo());
	menu.showAtMouseEvent(evt);
}

/**
 * Shows the right-click menu for several selected notes, like the file explorer's. `newFolder`
 * makes a tag folder and moves the notes into it.
 */
export function showNotesMenu(
	evt: MouseEvent,
	app: App,
	files: TFile[],
	newFolder: (() => void) | undefined,
	actions: NoteActions,
): void {
	const menu = explorerMenu();
	if (newFolder) {
		menu.addItem((item) =>
			item
				.setSection('action-primary')
				.setTitle(`New folder with ${files.length} items`)
				.setIcon('lucide-folder-plus')
				.onClick(newFolder),
		);
	}
	menu.addItem((item) =>
		item
			.setSection('danger')
			.setTitle('Delete')
			.setIcon('lucide-trash-2')
			.setWarning(true)
			// Like the core file explorer: Obsidian asks for each note, following the user's settings.
			.onClick(() => actions.delete(files)),
	);
	app.workspace.trigger('files-menu', menu, files, EXPLORER_SOURCE, null);
	redirectMoveItem(menu, () => actions.moveTo());
	menu.showAtMouseEvent(evt);
}

/** Copies a note next to itself as "Name 1", "Name 2", ... and opens the copy. Returns the copy, for undo. */
async function makeCopy(app: App, file: TFile): Promise<UndoStep> {
	const base = file.path.slice(0, file.path.length - file.extension.length - 1);
	let path = '';
	for (let i = 1; path === '' || app.vault.getAbstractFileByPath(path); i++) path = `${base} ${i}.${file.extension}`;
	const copy = await app.vault.copy(file, path);
	const content = await app.vault.read(copy);
	await app.workspace.getLeaf(false).openFile(copy);
	return undoStep(`Made a copy of ${file.basename}`, { created: [{ path: copy.path, content }] });
}
