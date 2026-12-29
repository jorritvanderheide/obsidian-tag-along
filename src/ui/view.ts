import {
	type HoverParent,
	type HoverPopover,
	ItemView,
	Scope,
	setIcon,
	type TFile,
	type ViewStateResult,
	type WorkspaceLeaf,
} from 'obsidian';
import { reorderFolders } from '../core/reorder';
import type { FolderNode, TagTree } from '../core/tree';
import type { PluginHost } from '../host';
import { toggle } from '../settings';
import { folderIcon, showFolderMenu } from './folder-menu';
import { showNoteMenu, showNotesMenu } from './note-menu';
import { showSortMenu } from './sort-menu';
import { TreeDrag } from './tree-drag';
import { TreeInput } from './tree-input';
import { TreeRename } from './tree-rename';
import { fileAt, type FolderRow, TreeRenderer } from './tree-renderer';

export const VIEW_TYPE = 'tag-along-view';

export class TagAlongView extends ItemView implements HoverParent {
	hoverPopover: HoverPopover | null = null;
	navigation = false;

	private opened = false;
	private tree: TagTree | null = null;
	private expanded = new Set<string>();
	private activePath: string | null = null;
	/** Set when a redraw was held back while a note was being renamed. */
	private renderPending = false;
	private readonly rename = new TreeRename(this.app, () => {
		if (this.renderPending) this.render();
	});
	private readonly input = new TreeInput({
		app: this.app,
		renderer: () => this.renderer,
		toggleFolder: (row) => this.toggleFolder(row),
		rename: (rowEl, file) => this.rename.start(rowEl, file),
	});
	private readonly drag = new TreeDrag({
		app: this.app,
		renderer: () => this.renderer,
		notesAt: (noteEl) => this.notesAt(noteEl),
		siblings: (node) => this.siblings(node),
		reorder: (dragged, target, before) => this.reorder(dragged, target, before),
	});

	private scrollEl!: HTMLElement;
	private renderer!: TreeRenderer;
	private compactButton!: HTMLElement;
	private filterButton!: HTMLElement;
	private expandButton!: HTMLElement;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: PluginHost,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Tag Along';
	}

	getIcon(): string {
		return 'tags';
	}

	protected async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.buildToolbar(this.contentEl.createDiv({ cls: 'nav-header' }));
		this.scrollEl = this.contentEl.createDiv({ cls: 'nav-files-container' });
		this.renderer = new TreeRenderer(this.scrollEl.createDiv({ cls: 'tag-along-tree' }), {
			isExpanded: (key) => this.expanded.has(key),
			activePath: () => this.activePath,
			isSelected: (path) => this.input.isSelected(path),
			showNoteCount: () => this.plugin.settings.showNoteCount,
			folderLabels: () => this.plugin.settings.folderLabels,
			iconFor: (node) => (this.tree ? folderIcon(this.plugin.settings.folderIcons, this.tree, node) : undefined),
		});

		this.registerDomEvent(this.scrollEl, 'click', (evt) => this.onClick(evt));
		this.registerDomEvent(this.scrollEl, 'auxclick', (evt) => {
			if (evt.button === 1) this.onClick(evt);
		});
		this.registerDomEvent(this.scrollEl, 'mouseover', (evt) => this.onHover(evt));
		this.registerDomEvent(this.scrollEl, 'dragstart', (evt) => this.drag.onDragStart(evt));
		this.registerDomEvent(this.scrollEl, 'dragover', (evt) => this.drag.onDragOver(evt));
		this.registerDomEvent(this.scrollEl, 'drop', (evt) => this.drag.onDrop(evt));
		this.registerDomEvent(this.scrollEl, 'dragend', () => this.drag.onDragEnd());
		this.registerDomEvent(this.scrollEl, 'dragleave', (evt) => {
			// Leaving a row for the next one redraws the line; leaving the pane takes it away.
			if (!this.scrollEl.contains(evt.relatedTarget as Node | null)) this.drag.clearIndicator();
		});
		this.registerDomEvent(this.scrollEl, 'contextmenu', (evt) => this.onContextMenu(evt));
		this.registerEvent(this.app.workspace.on('file-open', (file) => this.setActiveFile(file)));
		// Renaming the open note does not open it again; the redraw that follows picks up the new path.
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (oldPath === this.activePath) this.activePath = file.path;
			}),
		);
		this.scope = new Scope(this.app.scope);
		this.input.registerKeys(this.scope);

		this.activePath = this.app.workspace.getActiveFile()?.path ?? null;
		this.opened = true;
		this.refresh();
		return Promise.resolve();
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), expanded: [...this.expanded] };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const expanded = (state as { expanded?: unknown } | null)?.expanded;
		if (Array.isArray(expanded)) {
			this.expanded = new Set(expanded.filter((key): key is string => typeof key === 'string'));
			this.render();
		}
		await super.setState(state, result);
	}

	/** Picks up the current tree (shared by all views) and redraws. */
	refresh(): void {
		// A pane that comes back with the workspace opens before the plugin has read the vault's
		// tags, which it does when the layout is ready. Drawing then would say there are no tagged
		// notes, a moment before the tree. The plugin refreshes every view once it has read them.
		// Asked of the plugin and not of the workspace, whose layout is not ready again each time
		// a saved workspace is loaded, with nothing to refresh the pane after.
		if (!this.opened || !this.plugin.ready) return;
		const { settings } = this.plugin;
		this.tree = this.plugin.tree();
		this.input.forgetMissing();
		this.compactButton.toggleClass('is-active', settings.compactFolders);
		this.filterButton.toggleClass('is-active', settings.filterFolders);
		this.render();
	}

	/** Collapses everything when any folder is open, otherwise opens all tag folders. */
	toggleAll(): void {
		if (this.renderer.anyFolderOpen()) this.collapseAll();
		else this.expandAll();
	}

	collapseAll(): void {
		this.expanded.clear();
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	/** Opens every tag folder. Filter folders stay closed, as opening them would multiply the tree. */
	expandAll(): void {
		const tree = this.tree;
		if (!tree) return;
		const expand = (folders: FolderNode[]) => {
			for (const node of folders) {
				this.expanded.add(node.key);
				expand(tree.children(node).folders);
			}
		};
		expand(tree.root().folders);
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	/** Opens the folders down to a note, scrolls to it and flashes it. Returns false when it is not shown. */
	revealNote(path: string): boolean {
		const folders = this.tree?.pathToNote(path);
		if (!folders) return false;
		// A note listed at the top has no folder to open, and its row sits at the root.
		const noteEl = this.renderer.noteRow(path, this.openPath(folders)?.key ?? '');
		if (!noteEl) return false;
		this.input.setFocus(noteEl);
		flash(noteEl);
		return true;
	}

	/** Opens the folder of a tag and the folders above it, scrolls to it and flashes it. */
	revealTag(tag: string): boolean {
		const folder = this.openPath(this.tree?.pathToTag(tag));
		const row = folder && this.renderer.folderRow(folder.key);
		if (!row) return false;
		this.input.setFocus(row.selfEl);
		flash(row.selfEl);
		return true;
	}

	private openPath(folders: FolderNode[] | undefined): FolderNode | undefined {
		if (!folders?.length) return undefined;
		for (const folder of folders) this.expanded.add(folder.key);
		this.render();
		this.app.workspace.requestSaveLayout();
		return folders[folders.length - 1];
	}

	/** The folders at the level of `node`, in the order they are shown. */
	private siblings(node: FolderNode): FolderNode[] {
		if (!this.tree) return [];
		return (node.parent ? this.tree.children(node.parent) : this.tree.root()).folders;
	}

	/** Writes down the order of a folder's level after one of its folders was dragged. */
	private reorder(dragged: FolderNode, target: FolderNode, before: boolean): void {
		const tree = this.tree;
		if (!tree) return;
		const siblings = this.siblings(dragged).map((node) => tree.levelTag(node));
		void this.plugin.updateSettings((s) =>
			reorderFolders(s, siblings, tree.levelTag(dragged), tree.levelTag(target), before),
		);
	}

	private notesAt(noteEl: HTMLElement): TFile[] {
		const file = fileAt(this.app, noteEl);
		return this.input.selectionFor(noteEl.dataset.path ?? '') ?? (file ? [file] : []);
	}

	private toggleFolder(row: FolderRow): void {
		if (!this.tree) return;
		const { key } = row.node;
		if (this.expanded.has(key)) this.expanded.delete(key);
		else this.expanded.add(key);
		this.renderer.updateFolder(this.tree, row);
		this.updateExpandButton();
		this.app.workspace.requestSaveLayout();
	}

	private buildToolbar(headerEl: HTMLElement): void {
		const buttonsEl = headerEl.createDiv({ cls: 'nav-buttons-container' });
		const button = (icon: string, label: string, onClick: (evt: MouseEvent) => void) => {
			const el = buttonsEl.createDiv({ cls: 'clickable-icon nav-action-button', attr: { 'aria-label': label } });
			setIcon(el, icon);
			this.registerDomEvent(el, 'click', onClick);
			return el;
		};
		button('lucide-sort-asc', 'Change sort order', (evt) => showSortMenu(evt, this.plugin));
		this.compactButton = button('folder-minus', 'Compact folders', () => {
			void this.plugin.updateSettings(toggle('compactFolders'));
		});
		this.filterButton = button('filter', 'Filter folders', () => {
			void this.plugin.updateSettings(toggle('filterFolders'));
		});
		this.expandButton = button('chevrons-down-up', 'Collapse all', () => this.toggleAll());
	}

	private updateExpandButton(): void {
		const collapse = this.renderer.anyFolderOpen();
		setIcon(this.expandButton, collapse ? 'chevrons-down-up' : 'chevrons-up-down');
		this.expandButton.setAttribute('aria-label', collapse ? 'Collapse all' : 'Expand all');
	}

	private render(): void {
		if (!this.tree) return;
		if (this.rename.isActive()) {
			this.renderPending = true;
			return;
		}
		this.renderPending = false;
		// What styles.css hangs the labels' layout on: the text edge the rows share with a label's
		// name, and the room at the top of the list.
		this.scrollEl.toggleClass('tag-along-labels', this.plugin.settings.folderLabels);
		const scrollTop = this.scrollEl.scrollTop;
		this.renderer.render(this.tree);
		this.input.afterRender();
		this.scrollEl.scrollTop = scrollTop;
		this.updateExpandButton();
	}

	private onClick(evt: MouseEvent): void {
		const target = evt.target as HTMLElement;
		// Clicks in a name being edited place the cursor.
		if (this.rename.contains(target)) return;
		const row = this.renderer.folderRowAt(target);
		if (row) {
			this.input.onFolderClick(row);
			return;
		}
		const noteEl = this.renderer.noteRowAt(target);
		const file = fileAt(this.app, noteEl);
		if (!noteEl || !file) return;
		evt.preventDefault();
		this.input.onNoteClick(evt, noteEl, file);
	}

	private onContextMenu(evt: MouseEvent): void {
		const target = evt.target as HTMLElement;
		// A name being edited keeps the menu for cutting and pasting.
		if (this.rename.contains(target)) return;
		const noteEl = this.renderer.noteRowAt(target);
		const file = fileAt(this.app, noteEl);
		if (noteEl && file) {
			evt.preventDefault();
			const selection = this.input.selectionFor(file.path);
			if (selection) {
				showNotesMenu(evt, this.app, selection, this.leaf);
			} else {
				this.input.clearSelection();
				// Wait for the menu to close, so it does not take the focus away from the name.
				showNoteMenu(evt, this.app, file, this.leaf, () =>
					window.requestAnimationFrame(() => this.rename.start(noteEl, file)),
				);
			}
			return;
		}
		const row = this.renderer.folderRowAt(target);
		if (!row || !this.tree) return;
		// Filter folders have no menu of their own, but should not show a default one either.
		evt.preventDefault();
		if (row.node.kind === 'folder') showFolderMenu(evt, this.plugin, this.tree, row.node);
	}

	private onHover(evt: MouseEvent): void {
		const targetEl = this.renderer.noteRowAt(evt.target);
		const path = targetEl?.dataset.path;
		if (!targetEl || !path || targetEl.contains(evt.relatedTarget as Node | null)) return;
		this.app.workspace.trigger('hover-link', {
			event: evt,
			source: VIEW_TYPE,
			hoverParent: this,
			targetEl,
			linktext: path,
		});
	}

	private setActiveFile(file: TFile | null): void {
		const previous = this.activePath;
		this.activePath = file?.path ?? null;
		this.renderer.setActive(previous, this.activePath);
	}
}

/** Scrolls a row into view and flashes it, like the core file explorer does when revealing a file. */
function flash(el: HTMLElement): void {
	el.scrollIntoView({ block: 'center' });
	el.addClass('is-flashing');
	window.setTimeout(() => el.removeClass('is-flashing'), 750);
}
