import { type App, Keymap, type Scope, type TFile } from 'obsidian';
import { type FocusKey, moveFocus } from '../core/keyboard';
import { afterMove, pickedNotes, rangeBetween } from '../core/select';
import type { FolderNode } from '../core/tree';
import type { FolderRow, TreeRenderer } from './tree-renderer';

/** A note in the tree, and the folder it was picked up from; undefined at the top of the tree. */
export interface NoteItem {
	file: TFile;
	source: FolderNode | undefined;
}

export interface TreeInputHost {
	readonly app: App;
	renderer(): TreeRenderer;
	toggleFolder(row: FolderRow): void;
	rename(rowEl: HTMLElement, file: TFile): void;
	renameFolder(row: FolderRow): void;
	/** Deletes the tags of tag folders from every note. */
	deleteFolders(rows: FolderRow[]): void;
	cut(): void;
	copy(): void;
	paste(): void;
	/** Deletes notes after Obsidian asks, so undo can bring them back. */
	deleteNotes(files: TFile[]): void;
	/** Takes back the last change made in the tree. */
	undo(): void;
	/** Does the last undone change again. */
	redo(): void;
}

/** Clicks, selection and keyboard focus in the tree, handled like the core file explorer. */
export class TreeInput {
	/**
	 * Selected notes by path, with the folder each was selected in: Alt-click toggles one,
	 * Shift-click selects a range.
	 */
	private readonly selected = new Map<string, FolderNode | undefined>();
	/** Selected tag folders by key, the same way. Notes and folders aren't selected together. */
	private readonly selectedFolders = new Set<string>();
	/** The row that the next Shift-click selects from. */
	private anchorEl: HTMLElement | null = null;
	/** The row with keyboard focus, and an id to find it again after a redraw. */
	private focusedEl: HTMLElement | null = null;
	private focusedId: string | null = null;

	constructor(private readonly host: TreeInputHost) {}

	isSelected(path: string): boolean {
		return this.selected.has(path);
	}

	isFolderSelected(key: string): boolean {
		return this.selectedFolders.has(key);
	}

	/** The folders an action on `row` takes: the selection when the row is one of several selected, otherwise the row. */
	foldersAt(row: FolderRow): FolderRow[] {
		if (this.selectedFolders.size < 2 || !this.selectedFolders.has(row.node.key)) return [row];
		const renderer = this.host.renderer();
		return [...this.selectedFolders]
			.map((key) => renderer.folderRow(key))
			.filter((selected): selected is FolderRow => selected?.node.kind === 'folder');
	}

	/** The selected notes, when `path` is one of several selected notes. */
	selectionFor(path: string): TFile[] | undefined {
		if (this.selected.size < 2 || !this.selected.has(path)) return undefined;
		return [...this.selected.keys()]
			.map((selected) => this.host.app.vault.getFileByPath(selected))
			.filter((file): file is TFile => file !== null);
	}

	/**
	 * The notes that a drag, cut or copy from a note row takes: the selection when the row is one of
	 * several selected notes, otherwise just that note, each with the folder it came from.
	 */
	itemsAt(noteEl: HTMLElement): NoteItem[] {
		const path = noteEl.dataset.path ?? '';
		const items: NoteItem[] = [];
		for (const [selected, source] of pickedNotes(
			this.selected,
			path,
			this.host.renderer().folderOfNoteRow(noteEl)?.node,
		)) {
			const file = this.host.app.vault.getFileByPath(selected);
			if (file) items.push({ file, source });
		}
		return items;
	}

	/** Selected notes that were moved into `target` stay selected, there. */
	moved(paths: string[], target: FolderNode): void {
		afterMove(this.selected, paths, target);
	}

	/** The row with keyboard focus, if it is still drawn. */
	focused(): HTMLElement | undefined {
		return this.focusedRow();
	}

	/** Drops notes from the selection that no longer exist. */
	forgetMissing(): void {
		for (const path of [...this.selected.keys()]) {
			if (!this.host.app.vault.getFileByPath(path)) this.selected.delete(path);
		}
	}

	/** Restores the focus highlight after the tree was redrawn. */
	afterRender(): void {
		this.focusedRow()?.addClass('has-focus');
		// Folders that were renamed or deleted, or are inside a closed folder now, drop out of the selection.
		const renderer = this.host.renderer();
		for (const key of [...this.selectedFolders]) {
			if (!renderer.folderRow(key)) this.selectedFolders.delete(key);
		}
	}

	/** A click on a folder opens or closes it; with Alt or Shift it selects the folder instead. */
	onFolderClick(evt: MouseEvent, row: FolderRow): void {
		this.setFocus(row.selfEl);
		if (row.node.kind === 'folder' && !Keymap.isModEvent(evt) && (evt.altKey || evt.shiftKey)) {
			this.selectFolder(row, evt.shiftKey);
			return;
		}
		this.clearSelection();
		this.anchorEl = row.selfEl;
		this.host.toggleFolder(row);
	}

	onNoteClick(evt: MouseEvent, el: HTMLElement, file: TFile): void {
		this.setFocus(el);
		if (!Keymap.isModEvent(evt) && (evt.altKey || evt.shiftKey)) {
			this.select(el, file.path, evt.shiftKey);
			return;
		}
		this.clearSelection();
		this.anchorEl = el;
		void this.host.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file);
	}

	clearSelection(): void {
		if (this.selected.size === 0 && this.selectedFolders.size === 0) return;
		this.selected.clear();
		this.selectedFolders.clear();
		this.host.renderer().updateSelection();
	}

	setFocus(el: HTMLElement | undefined): void {
		this.focusedRow()?.removeClass('has-focus');
		this.focusedEl = el ?? null;
		this.focusedId = el ? this.host.renderer().rowId(el) : null;
		if (!el) return;
		el.addClass('has-focus');
		el.scrollIntoView({ block: 'nearest' });
	}

	/** Keys while the view has focus. Handlers return false to stop the key from doing anything else. */
	registerKeys(scope: Scope): void {
		const arrows: [string, FocusKey][] = [
			['ArrowUp', 'up'],
			['ArrowDown', 'down'],
			['ArrowLeft', 'left'],
			['ArrowRight', 'right'],
		];
		for (const [key, direction] of arrows) {
			scope.register([], key, () => {
				this.moveFocus(direction);
				return false;
			});
		}
		const open = (evt: KeyboardEvent) => {
			this.openFocused(evt);
			return false;
		};
		scope.register([], 'Enter', open);
		scope.register(['Mod'], 'Enter', open);
		scope.register([], 'F2', () => {
			const rowEl = this.focusedRow();
			const file = this.focusedFile();
			const folder = this.focusedFolder();
			if (rowEl && file) this.host.rename(rowEl, file);
			else if (folder) this.host.renameFolder(folder);
			return false;
		});
		const remove = () => {
			const folder = this.focusedFolder();
			if (folder) this.host.deleteFolders(this.foldersAt(folder));
			else this.deleteFocused();
			return false;
		};
		const clipboard = (action: () => void) => () => {
			action();
			return false;
		};
		scope.register(
			['Mod'],
			'X',
			clipboard(() => this.host.cut()),
		);
		scope.register(
			['Mod'],
			'C',
			clipboard(() => this.host.copy()),
		);
		scope.register(
			['Mod'],
			'V',
			clipboard(() => this.host.paste()),
		);
		scope.register(
			['Mod'],
			'Z',
			clipboard(() => this.host.undo()),
		);
		// Both redo keys, as in Obsidian's editor.
		scope.register(
			['Mod', 'Shift'],
			'Z',
			clipboard(() => this.host.redo()),
		);
		scope.register(
			['Mod'],
			'Y',
			clipboard(() => this.host.redo()),
		);
		scope.register([], 'Delete', remove);
		scope.register([], 'Backspace', remove);
		scope.register([], 'Escape', () => {
			if (this.selected.size === 0 && this.selectedFolders.size === 0) return true;
			this.clearSelection();
			return false;
		});
	}

	private select(el: HTMLElement, path: string, range: boolean): void {
		const renderer = this.host.renderer();
		this.selectedFolders.clear();
		if (range) {
			const from = this.anchorEl?.isConnected ? this.anchorEl : undefined;
			for (const row of rangeBetween(renderer.noteRowsInOrder(), from, el)) {
				if (row.dataset.path) this.selected.set(row.dataset.path, renderer.folderOfNoteRow(row)?.node);
			}
		} else {
			if (this.selected.has(path)) this.selected.delete(path);
			else this.selected.set(path, renderer.folderOfNoteRow(el)?.node);
			this.anchorEl = el;
		}
		this.host.renderer().updateSelection();
	}

	private selectFolder(row: FolderRow, range: boolean): void {
		const renderer = this.host.renderer();
		const { key } = row.node;
		this.selected.clear();
		if (range) {
			const from = this.anchorEl?.isConnected ? this.anchorEl : undefined;
			for (const el of rangeBetween(renderer.folderRowsInOrder(), from, row.selfEl)) {
				if (el.dataset.key !== undefined) this.selectedFolders.add(el.dataset.key);
			}
		} else {
			if (this.selectedFolders.has(key)) this.selectedFolders.delete(key);
			else this.selectedFolders.add(key);
			this.anchorEl = row.selfEl;
		}
		renderer.updateSelection();
	}

	private moveFocus(direction: FocusKey): void {
		const renderer = this.host.renderer();
		const rows = renderer.rowsInOrder();
		const current = this.focusedRow();
		const move = moveFocus(
			rows.map((el) => renderer.focusRow(el)),
			current ? rows.indexOf(current) : -1,
			direction,
		);
		const target = rows[move.index];
		const row =
			move.toggle && target?.dataset.key !== undefined ? renderer.folderRow(target.dataset.key) : undefined;
		if (row) this.host.toggleFolder(row);
		else this.setFocus(target);
	}

	private openFocused(evt: KeyboardEvent): void {
		const key = this.focusedRow()?.dataset.key;
		const row = key !== undefined ? this.host.renderer().folderRow(key) : undefined;
		if (row) {
			this.host.toggleFolder(row);
			return;
		}
		const file = this.focusedFile();
		if (file) void this.host.app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file);
	}

	/** Deletes the focused note, or all selected notes when the focused note is one of them. */
	private deleteFocused(): void {
		const file = this.focusedFile();
		if (!file) return;
		const paths = this.selected.has(file.path) ? [...this.selected.keys()] : [file.path];
		this.host.deleteNotes(
			paths
				.map((path) => this.host.app.vault.getFileByPath(path))
				.filter((target): target is TFile => target !== null),
		);
	}

	private focusedRow(): HTMLElement | undefined {
		if (this.focusedEl?.isConnected) return this.focusedEl;
		// The row was redrawn: find its replacement.
		this.focusedEl = this.focusedId === null ? null : (this.host.renderer().findRow(this.focusedId) ?? null);
		return this.focusedEl ?? undefined;
	}

	private focusedFolder(): FolderRow | undefined {
		const key = this.focusedRow()?.dataset.key;
		const row = key === undefined ? undefined : this.host.renderer().folderRow(key);
		return row?.node.kind === 'folder' ? row : undefined;
	}

	private focusedFile(): TFile | null {
		const path = this.focusedRow()?.dataset.path;
		return path ? this.host.app.vault.getFileByPath(path) : null;
	}
}
