import { setIcon } from 'obsidian';
import type { FocusRow } from '../core/keyboard';
import type { NoteEntry } from '../core/tags';
import { type Children, type FolderNode, isInsideFolder, type TagTree } from '../core/tree';

export interface FolderRow {
	node: FolderNode;
	/** The whole folder: its title row and its contents. */
	itemEl: HTMLElement;
	/** The row itself, which is what is clicked, focused and dragged. */
	selfEl: HTMLElement;
	childrenEl: HTMLElement;
	iconEl: HTMLElement;
	depth: number;
}

export interface RenderState {
	isExpanded(key: string): boolean;
	activePath(): string | null;
	isSelected(path: string): boolean;
	isFolderSelected(key: string): boolean;
	/**
	 * True for a note that was cut and waits to be pasted into another folder, in the folder with key
	 * `folderKey` (empty at the top of the tree): only the folder it was cut from shows it as cut.
	 */
	isCut(path: string, folderKey: string): boolean;
	showNoteCount(): boolean;
	iconFor(node: FolderNode): string | undefined;
}

/**
 * Draws the tree with the core file explorer's markup and keeps track of the rows it drew, so the
 * view can find them again. Only open folders have their contents drawn.
 */
export class TreeRenderer {
	private readonly folderRows = new Map<string, FolderRow>();
	private readonly noteRows = new Map<string, HTMLElement[]>();
	private readonly rowDepths = new WeakMap<HTMLElement, number>();

	constructor(
		private readonly rootEl: HTMLElement,
		private readonly state: RenderState,
	) {
		rootEl.setAttribute('role', 'tree');
	}

	render(tree: TagTree): void {
		this.folderRows.clear();
		this.noteRows.clear();
		this.rootEl.empty();
		const children = tree.root();
		if (children.folders.length === 0 && children.notes.length === 0) {
			this.rootEl.createDiv({ cls: 'pane-empty', text: 'No tagged notes yet.' });
			return;
		}
		// Top-level items go straight into the root: a `tree-item-children` wrapper would add an
		// extra indent and indentation guide.
		this.renderChildren(tree, children, this.rootEl, 0);
	}

	folderRow(key: string): FolderRow | undefined {
		return this.folderRows.get(key);
	}

	/** Whether any folder that is currently drawn is open. */
	anyFolderOpen(): boolean {
		for (const key of this.folderRows.keys()) {
			if (this.state.isExpanded(key)) return true;
		}
		return false;
	}

	/** Redraws a folder after it was opened or closed. */
	updateFolder(tree: TagTree, row: FolderRow): void {
		const expanded = this.state.isExpanded(row.node.key);
		row.itemEl.toggleClass('is-collapsed', !expanded);
		row.iconEl.toggleClass('is-collapsed', !expanded);
		row.selfEl.setAttribute('aria-expanded', String(expanded));
		row.childrenEl.empty();
		this.forgetRemovedRows(row.node.key);
		if (expanded) this.renderChildren(tree, tree.children(row.node), row.childrenEl, row.depth + 1);
	}

	/** All rows in the order they are shown, folders and notes. */
	rowsInOrder(): HTMLElement[] {
		return Array.from(this.rootEl.querySelectorAll<HTMLElement>('.tree-item-self'));
	}

	/** What keyboard navigation needs to know about a row. */
	focusRow(el: HTMLElement): FocusRow {
		const key = el.dataset.key;
		return {
			depth: this.rowDepths.get(el) ?? 0,
			folder: key !== undefined,
			open: key !== undefined && this.state.isExpanded(key),
		};
	}

	/** The folder row an event happened in, if any. */
	folderRowAt(target: EventTarget | null): FolderRow | undefined {
		const key = (target as HTMLElement | null)?.closest<HTMLElement>('.nav-folder-title')?.dataset.key;
		return key === undefined ? undefined : this.folderRows.get(key);
	}

	/** The note row an event happened in, if any. */
	noteRowAt(target: EventTarget | null): HTMLElement | undefined {
		return (target as HTMLElement | null)?.closest<HTMLElement>('.nav-file-title') ?? undefined;
	}

	/** The row of a note as it is drawn in one folder; the key is empty at the top of the tree. */
	noteRow(path: string, folderKey: string): HTMLElement | undefined {
		return this.noteRows.get(path)?.find((el) => this.rowId(el) === noteRowId(folderKey, path));
	}

	/** An id that finds the same row again after a redraw. */
	rowId(el: HTMLElement): string {
		if (el.dataset.key !== undefined) return `folder:${el.dataset.key}`;
		return noteRowId(this.parentKey(el), el.dataset.path ?? '');
	}

	/** The folder a note row is drawn in; undefined at the top of the tree. */
	folderOfNoteRow(el: HTMLElement): FolderRow | undefined {
		const key = this.parentKey(el);
		return key === '' ? undefined : this.folderRows.get(key);
	}

	private parentKey(el: HTMLElement): string {
		const parent = el.parentElement?.parentElement?.closest('.nav-folder');
		return parent?.querySelector<HTMLElement>(':scope > .nav-folder-title')?.dataset.key ?? '';
	}

	findRow(id: string): HTMLElement | undefined {
		return this.rowsInOrder().find((el) => this.rowId(el) === id);
	}

	/** Note rows in the order they are shown. */
	noteRowsInOrder(): HTMLElement[] {
		return Array.from(this.rootEl.querySelectorAll<HTMLElement>('.nav-file-title'));
	}

	/** Tag folder rows in the order they are shown. */
	folderRowsInOrder(): HTMLElement[] {
		return this.rowsInOrder().filter((el) => this.folderRows.get(el.dataset.key ?? '\x00')?.node.kind === 'folder');
	}

	/** Re-applies the selection highlight to every drawn row, and the look of cut notes. */
	updateSelection(): void {
		for (const [key, row] of this.folderRows) setSelected(row.selfEl, this.state.isFolderSelected(key));
		for (const [path, rows] of this.noteRows) {
			for (const el of rows) {
				setSelected(el, this.state.isSelected(path));
				el.toggleClass('tag-along-cut', this.state.isCut(path, this.parentKey(el)));
			}
		}
	}

	setActive(previousPath: string | null, path: string | null): void {
		for (const el of this.noteRows.get(previousPath ?? '') ?? []) el.removeClass('is-active');
		for (const el of this.noteRows.get(path ?? '') ?? []) el.addClass('is-active');
	}

	private renderChildren(tree: TagTree, children: Children, parentEl: HTMLElement, depth: number): void {
		// Only the top of the tree has pinned folders; deeper levels leave the box alone.
		const pinned = depth === 0 ? children.folders.filter((node) => node.isPinned) : [];
		for (const node of children.folders) if (!pinned.includes(node)) this.renderFolder(tree, node, parentEl, depth);
		for (const note of children.notes) this.renderNote(note, parentEl, depth);
		// Pinned folders go below the untagged notes, in one box that styles.css puts at the bottom.
		if (pinned.length > 0) {
			const pinnedEl = parentEl.createDiv({ cls: 'tag-along-pinned' });
			for (const node of pinned) this.renderFolder(tree, node, pinnedEl, depth);
		}
		for (const node of children.filters) this.renderFolder(tree, node, parentEl, depth);
	}

	private renderFolder(tree: TagTree, node: FolderNode, parentEl: HTMLElement, depth: number): void {
		const expanded = this.state.isExpanded(node.key);
		const itemEl = parentEl.createDiv({ cls: 'tree-item nav-folder' });
		itemEl.toggleClass('is-collapsed', !expanded);

		const selfEl = itemEl.createDiv({
			cls: 'tree-item-self nav-folder-title is-clickable mod-collapsible',
			attr: { 'data-key': node.key, role: 'treeitem', 'aria-expanded': String(expanded) },
		});
		this.setDepth(selfEl, depth);
		if (node.kind === 'folder') setSelected(selfEl, this.state.isFolderSelected(node.key));
		// A custom icon takes the place of the collapse arrow. Without `collapse-icon` it is not rotated.
		const icon = this.state.iconFor(node);
		const iconEl = selfEl.createDiv({
			cls: icon ? 'tree-item-icon tag-along-folder-icon' : 'tree-item-icon collapse-icon',
		});
		iconEl.toggleClass('is-collapsed', !expanded);
		setIcon(iconEl, icon || 'right-triangle');
		// Every folder starts with a capital; the rest keeps its spelling, so `domain/app` shows as "Domain/app".
		const label = capitalize(node.label);
		selfEl.createDiv({ cls: 'tree-item-inner nav-folder-title-content', text: label });
		if (this.state.showNoteCount()) {
			selfEl.createDiv({ cls: 'tree-item-flair-outer' }).createSpan({
				cls: 'tree-item-flair',
				text: String(node.notes.length),
			});
		}
		if (node.kind === 'filter') {
			selfEl.addClass('tag-along-filter');
			selfEl.setAttribute('aria-label', `Narrow down by ${label}`);
		} else {
			// Tag folders can be dragged to change their order among their siblings.
			selfEl.setAttribute('draggable', 'true');
		}

		const childrenEl = itemEl.createDiv({ cls: 'tree-item-children nav-folder-children' });
		this.folderRows.set(node.key, { node, itemEl, selfEl, childrenEl, iconEl, depth });
		if (expanded) this.renderChildren(tree, tree.children(node), childrenEl, depth + 1);
	}

	private renderNote(note: NoteEntry, parentEl: HTMLElement, depth: number): void {
		const itemEl = parentEl.createDiv({ cls: 'tree-item nav-file' });
		const selfEl = itemEl.createDiv({
			cls: 'tree-item-self nav-file-title is-clickable tappable',
			attr: { 'data-path': note.path, role: 'treeitem', draggable: 'true' },
		});
		this.setDepth(selfEl, depth);
		selfEl.toggleClass('is-active', note.path === this.state.activePath());
		setSelected(selfEl, this.state.isSelected(note.path));
		selfEl.toggleClass('tag-along-cut', this.state.isCut(note.path, this.parentKey(selfEl)));
		selfEl.createDiv({ cls: 'tree-item-inner nav-file-title-content', text: note.name });

		const rows = this.noteRows.get(note.path);
		if (rows) rows.push(selfEl);
		else this.noteRows.set(note.path, [selfEl]);
	}

	/** Lets styles.css stretch the row highlight to the full width, like the core file explorer. */
	private setDepth(rowEl: HTMLElement, depth: number): void {
		this.rowDepths.set(rowEl, depth);
		if (depth > 0) rowEl.setCssProps({ '--tag-along-depth': String(depth) });
	}

	/** Drops lookups for rows that were inside a folder that just closed. */
	private forgetRemovedRows(folderKey: string): void {
		for (const key of this.folderRows.keys()) {
			if (isInsideFolder(key, folderKey)) this.folderRows.delete(key);
		}
		for (const [path, rows] of this.noteRows) {
			const kept = rows.filter((el) => el.isConnected);
			if (kept.length === 0) this.noteRows.delete(path);
			else if (kept.length !== rows.length) this.noteRows.set(path, kept);
		}
	}
}

function noteRowId(folderKey: string, path: string): string {
	return `note:${folderKey}:${path}`;
}

function capitalize(label: string): string {
	return label.charAt(0).toLocaleUpperCase() + label.slice(1);
}

function setSelected(rowEl: HTMLElement, selected: boolean): void {
	rowEl.toggleClass('is-selected', selected);
	rowEl.setAttribute('aria-selected', String(selected));
}
