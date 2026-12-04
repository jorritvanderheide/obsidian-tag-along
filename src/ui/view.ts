import {
	getAllTags,
	type HoverParent,
	type HoverPopover,
	ItemView,
	Notice,
	Scope,
	setIcon,
	type TFile,
	type TFolder,
	type ViewStateResult,
	type WorkspaceLeaf,
} from 'obsidian';
import { moveTargets, tagBookmarkUrl, tagSearchQuery } from '../core/folder-actions';
import { reorderFolders } from '../core/reorder';
import { copiedTag, movedTag, newFolderTag, renamedTag, renameFolderKey, sourcePrefixes } from '../core/retag';
import { isCutRow } from '../core/select';
import { applyChange } from '../core/tag-format';
import { type FolderNode, isInsideFilter, type TagTree } from '../core/tree';
import type { PluginHost } from '../host';
import { NewFileTagger } from '../new-file-tag';
import { deleteTagSettings, renameTagSettings } from '../settings';
import {
	copyNotes,
	copyTagInNotes,
	deleteTagsInNotes,
	moveNotes,
	notesText,
	notesWithTag,
	removeFromFolders,
	renameTagInNotes,
	tagsInVault,
	wouldMerge,
} from '../tag-edits';
import { deleteNotes, undoStep } from '../undo';
import { confirmChange } from './confirm-modal';
import { bookmarks, globalSearch } from './core-plugins';
import { type CreateActions, type FolderActions, folderIcon, showFolderMenu, showFoldersMenu, showRootMenu } from './folder-menu';
import { addCreatorItems } from './menu-bridge';
import { type NoteActions, showNoteMenu, showNotesMenu } from './note-menu';
import { TagMoveModal } from './tag-move-modal';
import { showSortMenu } from './sort-menu';
import { type NoteTarget, TreeDrag } from './tree-drag';
import { type NoteItem, TreeInput } from './tree-input';
import { TreeRename } from './tree-rename';
import { type FolderRow, TreeRenderer } from './tree-renderer';

export const VIEW_TYPE = 'tag-along-view';

const MERGED_FOLDER = 'This folder merges two tags. Move it back into its parent first.';

export class TagAlongView extends ItemView implements HoverParent {
	hoverPopover: HoverPopover | null = null;
	navigation = false;

	private opened = false;
	private tree: TagTree | null = null;
	private expanded = new Set<string>();
	private activePath: string | null = null;
	/** Notes cut or copied from the tree, waiting to be pasted into a folder. */
	private clipboard: { items: NoteItem[]; cut: boolean } | null = null;
	/** Set when a redraw was held back while a note was being renamed. */
	private renderPending = false;
	/** Puts what other plugins' New... items make into the tag folder they were clicked in. */
	private readonly newFiles = new NewFileTagger(
		this.app,
		() => this.plugin.settings.tagFormat,
		(step) => this.plugin.remember(step),
	);
	private readonly rename = new TreeRename(
		this.app,
		() => {
			if (this.renderPending) this.render();
		},
		(step) => this.plugin.remember(step),
	);
	private readonly input = new TreeInput({
		app: this.app,
		renderer: () => this.renderer,
		toggleFolder: (row) => this.toggleFolder(row),
		rename: (rowEl, file) => this.rename.start(rowEl, file),
		renameFolder: (row) => this.startFolderRename(row),
		deleteFolders: (rows) => void this.deleteFolders(rows),
		cut: () => this.toClipboard(true, this.focusedNoteRow()),
		copy: () => this.toClipboard(false, this.focusedNoteRow()),
		paste: () => this.paste(this.noteTarget(this.input.focused() ?? null)),
		deleteNotes: (files) => void this.deleteNotes(files),
		undo: () => void this.plugin.undo(),
		redo: () => void this.plugin.redo(),
	});
	private readonly drag = new TreeDrag({
		app: this.app,
		renderer: () => this.renderer,
		itemsAt: (noteEl) => this.input.itemsAt(noteEl),
		siblings: (node) => this.siblings(node),
		reorder: (dragged, target, before) => this.reorder(dragged, target, before),
		noteTarget: (target) => this.noteTarget(target),
		describeDrop: (target, copy) => this.describeDrop(target, copy),
		dropNotes: (items, target, copy) => void this.dropNotes(items, target, copy),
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
		this.scrollEl = this.contentEl.createDiv({
			cls: 'nav-files-container',
		});
		this.renderer = new TreeRenderer(this.scrollEl.createDiv({ cls: 'tag-along-tree' }), {
			isExpanded: (key) => this.expanded.has(key),
			activePath: () => this.activePath,
			isSelected: (path) => this.input.isSelected(path),
			isFolderSelected: (key) => this.input.isFolderSelected(key),
			isCut: (path, folderKey) =>
				this.clipboard?.cut === true &&
				isCutRow(
					this.clipboard.items.map((item) => ({
						path: item.file.path,
						from: item.source?.key ?? '',
					})),
					path,
					folderKey,
				),
			showNoteCount: () => this.plugin.settings.showNoteCount,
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
		this.drag.takeNoteDrops(this.scrollEl);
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

	protected onClose(): Promise<void> {
		this.newFiles.disarm();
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
		if (!this.opened) return;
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
		const folder = this.openPath(this.tree?.pathToNote(path));
		const noteEl = folder && this.renderer.noteRow(path, folder.key);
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
		void this.plugin.updateSettings(
			(s) => reorderFolders(s, siblings, tree.levelTag(dragged), tree.levelTag(target), before),
			`Moved the folder ${dragged.label}`,
		);
	}

	/**
	 * Where notes dropped or pasted at `target` go. Tag folders take them; filter folders and the
	 * folders inside them don't. Notes at the top of the tree, and the empty space around them, are the
	 * top of the tree.
	 */
	private noteTarget(target: EventTarget | null): NoteTarget {
		const noteEl = this.renderer.noteRowAt(target);
		const row = noteEl ? this.renderer.folderOfNoteRow(noteEl) : this.renderer.folderRowAt(target);
		if (row) return row.node.kind === 'folder' && !isInsideFilter(row.node) ? row : undefined;
		return noteEl || this.scrollEl.contains(target as Node | null) ? 'root' : undefined;
	}

	/** The tag notes get when they go into a folder, as written in notes. */
	private targetTag(node: FolderNode): string | undefined {
		return this.tree?.folderTag(node) ?? node.chain[node.chain.length - 1];
	}

	private describeDrop(node: FolderNode | null, copy: boolean): string {
		if (!node) return 'Move out of folder';
		const tag = this.targetTag(node) ?? '';
		return copy ? `Add #${tag}` : `Move to #${tag}`;
	}

	/**
	 * Moves notes into a folder, swapping the tag of the folder each came from for the folder's tag,
	 * or copies them there, adding the folder's tag. Moving to the top of the tree (`node` null)
	 * removes the tag of the folder each came from.
	 */
	private async dropNotes(items: NoteItem[], node: FolderNode | null, copy: boolean): Promise<void> {
		const format = this.plugin.settings.tagFormat;
		if (!node) {
			if (!copy) await this.moveOutOfFolders(items);
			return;
		}
		const to = this.targetTag(node);
		if (to === undefined) return;
		if (copy) {
			const edits = await copyNotes(
				this.app,
				format,
				items.map((item) => item.file),
				to,
			);
			this.plugin.remember(undoStep(`Added #${to} to ${notesText(edits.length)}`, { edits }));
			return;
		}
		const moving = items.filter((item) => item.source?.key !== node.key);
		this.input.moved(
			moving.map((item) => item.file.path),
			node,
		);
		await this.moveNotesToTag(moving, to);
	}

	/** Moves notes from the folder each came from into the folder of `to`, which need not be shown. */
	private async moveNotesToTag(items: NoteItem[], to: string): Promise<void> {
		const moves = items.map((item) => ({ file: item.file, from: this.sourceTags(item) }));
		const edits = await moveNotes(this.app, this.plugin.settings.tagFormat, moves, to);
		this.plugin.remember(undoStep(`Moved ${notesText(edits.length)} to #${to}`, { edits }));
	}

	/** Takes notes out of the folder each came from, to the top of the tree. */
	private async moveOutOfFolders(items: NoteItem[]): Promise<void> {
		const moves = items
			.filter((item) => item.source !== undefined)
			.map((item) => ({ file: item.file, from: this.sourceTags(item) }));
		const edits = await removeFromFolders(this.app, this.plugin.settings.tagFormat, moves);
		this.plugin.remember(undoStep(`Moved ${notesText(edits.length)} out of their folder`, { edits }));
	}

	/** Asks for a tag folder, like "Move file to...", and moves the notes there. */
	private chooseNoteTarget(items: NoteItem[]): void {
		if (items.length === 0) return;
		new TagMoveModal(this.app, moveTargets(this.knownTags(), undefined), (tag) => {
			void (tag === undefined ? this.moveOutOfFolders(items) : this.moveNotesToTag(items, tag));
		}).open();
	}

	/** Every tag in the vault, and the folders made with New folder that no note has yet. */
	private knownTags(): string[] {
		return [...tagsInVault(this.app), ...this.plugin.settings.emptyFolders];
	}

	/** The tags, as written in a note, that put it in the folder it was picked up from. */
	private sourceTags(item: NoteItem): string[] {
		const tree = this.tree;
		const folderTag = item.source?.chain[item.source.chain.length - 1];
		if (!tree || folderTag === undefined) return [];
		const cache = this.app.metadataCache.getFileCache(item.file);
		return sourcePrefixes(cache ? (getAllTags(cache) ?? []) : [], folderTag, (tag) => tree.tags.shownTag(tag));
	}

	private focusedNoteRow(): HTMLElement | undefined {
		const el = this.input.focused();
		return el?.dataset.path === undefined ? undefined : el;
	}

	/** Cuts or copies the notes of a row: the selection it is in, or just that note. */
	private toClipboard(cut: boolean, noteEl: HTMLElement | undefined): void {
		const items = noteEl ? this.input.itemsAt(noteEl) : [];
		if (items.length === 0) return;
		this.clipboard = { items, cut };
		this.renderer.updateSelection();
		new Notice(`${cut ? 'Cut' : 'Copied'} ${notesText(items.length)}`);
	}

	/** Pastes into a folder, or, for cut notes, at the top of the tree, which takes them out of their folder. */
	private paste(place: NoteTarget): void {
		const clipboard = this.clipboard;
		const node = place === 'root' ? null : place?.node;
		if (node === undefined || !clipboard || (!node && !clipboard.cut)) return;
		// Cut notes can be pasted once; copied ones as often as you like.
		if (clipboard.cut) this.clipboard = null;
		void this.dropNotes(clipboard.items, node, !clipboard.cut);
		this.renderer.updateSelection();
	}

	/**
	 * Making things in the folder `node`, or at the top of the tree: a note or a folder, or what other
	 * plugins make, which then gets the folder's tag.
	 */
	private createActions(node: FolderNode | null): CreateActions {
		const tag = node ? this.targetTag(node) : undefined;
		return {
			newNote: () => void this.newNote(tag),
			newFolder: () => void this.newFolder(node),
			addOthers: (menu) =>
				addCreatorItems(this.app, menu, this.newFileParent(), () => {
					if (tag === undefined) this.newFiles.disarm();
					else this.newFiles.arm(tag);
				}),
		};
	}

	/** Where Obsidian's settings put new notes. A tag folder isn't a folder, so new files from it go there too. */
	private newFileParent(): TFolder {
		return this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? '');
	}

	/** Makes a note with the tag `tag`, or without tags at the top of the tree, and opens it to be named. */
	private async newNote(tag: string | undefined): Promise<void> {
		const folder = this.newFileParent();
		const prefix = folder.isRoot() ? '' : `${folder.path}/`;
		let path = '';
		for (let i = 0; path === '' || this.app.vault.getAbstractFileByPath(path); i++) {
			path = `${prefix}Untitled${i === 0 ? '' : ` ${i}`}.md`;
		}
		const content =
			tag === undefined
				? ''
				: applyChange('', [], { replace: new Map(), add: [tag], remove: new Set() }, this.plugin.settings.tagFormat);
		const file = await this.app.vault.create(path, content);
		this.plugin.remember(undoStep(`Made ${file.basename}`, { created: [{ path: file.path, content }] }));
		await this.app.workspace.getLeaf(false).openFile(file, { state: { mode: 'source' }, eState: { rename: 'all' } });
	}

	/**
	 * Makes a folder inside `parent`, or at the top of the tree, moves `items` into it, and starts
	 * renaming it. Without notes, the settings keep it until it is deleted or a note gets its tag.
	 */
	private async newFolder(parent: FolderNode | null, items: NoteItem[] = []): Promise<void> {
		const tree = this.tree;
		if (!tree) return;
		const parentTag = parent ? tree.folderTag(parent) : undefined;
		if (parent && parentTag === undefined) {
			new Notice(MERGED_FOLDER);
			return;
		}
		const tag = newFolderTag(parentTag, (t) => this.isTagTaken(t));
		await this.plugin.updateSettings((s) => ({ emptyFolders: [...s.emptyFolders, tag] }), `Made #${tag}`);
		// The plugin redraws the views after a short wait; the new folder has to be drawn now to name it.
		this.refresh();
		const folder = this.openPath(this.tree?.pathToTag(tag));
		// The notes go in first, so renaming the folder renames their tag too.
		if (folder && items.length > 0) await this.dropNotes(items, folder, false);
		const row = folder && this.renderer.folderRow(folder.key);
		// Wait for the menu to close, so it does not take the focus away from the name.
		if (row) window.requestAnimationFrame(() => this.startFolderRename(row));
	}

	/** Whether a note has the tag `tag` or a tag below it, or New folder made it. */
	private isTagTaken(tag: string): boolean {
		const lower = tag.toLowerCase();
		return (
			this.plugin.settings.emptyFolders.some((made) => made.toLowerCase() === lower) ||
			notesWithTag(this.app, tag).length > 0
		);
	}

	/**
	 * Makes a copy of a folder, like Make a copy in the file explorer: every note in it also gets the
	 * folder's tag with -1 added, the tags below it included. A folder without notes is copied empty.
	 */
	private async copyFolder(node: FolderNode): Promise<void> {
		const from = this.tree?.folderTag(node);
		if (from === undefined) {
			new Notice(MERGED_FOLDER);
			return;
		}
		const to = copiedTag(from, (t) => this.isTagTaken(t));
		const edits = await copyTagInNotes(this.app, this.plugin.settings.tagFormat, from, to);
		const settings =
			edits.length === 0 ? await this.plugin.updateSettings((s) => ({ emptyFolders: [...s.emptyFolders, to] })) : undefined;
		this.plugin.remember(undoStep(`Copied #${from} to #${to}`, settings ? { edits, settings } : { edits }));
	}

	/** Asks for a tag folder, like "Move folder to...", and moves the folder into it, changing the nesting of its tag. */
	private moveFolder(node: FolderNode): void {
		const from = this.tree?.folderTag(node);
		if (from === undefined) {
			new Notice(MERGED_FOLDER);
			return;
		}
		new TagMoveModal(this.app, moveTargets(this.knownTags(), from), (target) => {
			const to = movedTag(from, target);
			if (to === undefined) new Notice(`#${from} is already there`);
			else void this.retagFolder(node, from, to);
		}).open();
	}

	/** Searching the notes of a folder with core Search, when Search is on. */
	private searchAction(tag: string | undefined): FolderActions['search'] {
		const search = globalSearch(this.app);
		if (!search || tag === undefined) return undefined;
		return () => search(tagSearchQuery(tag));
	}

	/**
	 * Bookmarking a folder with core Bookmarks, when Bookmarks is on. The bookmark is a link that
	 * opens the folder in Tag Along, as core Bookmarks can only open real folders in the file explorer.
	 */
	private bookmarkAction(tag: string | undefined): FolderActions['bookmark'] {
		const plugin = bookmarks(this.app);
		if (!plugin || tag === undefined) return undefined;
		const url = tagBookmarkUrl(this.app.vault.getName(), tag);
		const existing = plugin.urlBookmarkLookup[url];
		if (existing) {
			return {
				title: 'Remove bookmark',
				run: () => {
					plugin.removeItem(existing);
					new Notice(`Removed the bookmark of #${tag}`);
				},
			};
		}
		return {
			title: 'Bookmark',
			run: () => {
				plugin.addItem({ type: 'url', ctime: Date.now(), url, title: `#${tag}` });
				new Notice(`Bookmarked #${tag}`);
			},
		};
	}

	private startFolderRename(stale: FolderRow): void {
		const tree = this.tree;
		// The menu may have closed after a redraw.
		const row = this.renderer.folderRow(stale.node.key) ?? stale;
		if (!tree || row.node.kind !== 'folder') return;
		const from = tree.folderTag(row.node);
		if (from === undefined) {
			new Notice(MERGED_FOLDER);
			return;
		}
		const { node } = row;
		this.input.setFocus(row.selfEl);
		this.rename.startFolder(row.selfEl, node.label, (label) => void this.renameFolder(node, from, label));
	}

	/**
	 * Renames the tag of a folder in every note in the vault, with the tags below it, and the folder
	 * settings that point at them. Asks first when the new name is a tag that already exists.
	 */
	private async renameFolder(node: FolderNode, from: string, label: string): Promise<void> {
		const to = renamedTag(from, node.chain.length, label);
		if (to === undefined) {
			new Notice(`"${label}" isn't a valid tag`);
			this.render();
			return;
		}
		await this.retagFolder(node, from, to, label);
	}

	/**
	 * Changes the tag of a folder from `from` to `to` in every note in the vault, with the tags below
	 * it, and the folder settings that point at them. Asks first when `to` already exists. `label` is
	 * the folder's new name when it was renamed where it is, so it and the folders in it stay open.
	 */
	private async retagFolder(node: FolderNode, from: string, to: string, label?: string): Promise<void> {
		if (to === from) return;
		if (wouldMerge(this.app, from, to)) {
			const ok = await confirmChange(
				this.app,
				`Merge into #${to}?`,
				`#${to} already exists. Its notes and the ${notesText(notesWithTag(this.app, from).length)} in #${from} will share one folder.`,
				'Merge',
				true,
			);
			if (!ok) {
				this.render();
				return;
			}
		}
		// Settings first, so a folder moved to the top level doesn't show up in its old parent for a moment.
		const settings = await this.plugin.updateSettings((s) => renameTagSettings(s, from, to));
		const shownFrom = node.chain[node.chain.length - 1] ?? '';
		const shownTo = label === undefined ? undefined : renamedTag(shownFrom, node.chain.length, label);
		if (shownTo !== undefined) {
			this.expanded = new Set([...this.expanded].map((key) => renameFolderKey(key, shownFrom, shownTo)));
			this.app.workspace.requestSaveLayout();
		}
		const edits = await renameTagInNotes(this.app, this.plugin.settings.tagFormat, from, to);
		const verb = label === undefined ? 'Moved' : 'Renamed';
		this.plugin.remember(undoStep(`${verb} #${from} to #${to}`, { edits, settings }));
	}

	/**
	 * Deletes the tags of folders, with the tags below them, in every note in the vault: they become
	 * `#deleted-tag`. Their folder settings go too.
	 */
	private async deleteFolders(rows: FolderRow[]): Promise<void> {
		const tree = this.tree;
		if (!tree || rows.length === 0 || rows.some((row) => row.node.kind !== 'folder')) return;
		const tags: string[] = [];
		for (const row of rows) {
			const tag = tree.folderTag(row.node);
			if (tag === undefined) {
				new Notice(MERGED_FOLDER);
				return;
			}
			tags.push(tag);
		}
		const edits = await deleteTagsInNotes(this.app, this.plugin.settings.tagFormat, tags);
		const settings = await this.plugin.updateSettings((s) => deleteTagSettings(s, tags));
		this.plugin.remember(undoStep(`Deleted ${tags.map((tag) => `#${tag}`).join(', ')}`, { edits, settings }));
	}

	/** The menu title for deleting folders. */
	private deleteTitle(rows: FolderRow[]): string {
		const node = rows[0]?.node;
		if (rows.length !== 1 || !node) return `Delete ${rows.length} tags`;
		return `Delete #${this.tree?.folderTag(node) ?? node.label}`;
	}

	/** Deletes notes after Obsidian asks, the way the user set it up, and remembers them for undo. */
	private async deleteNotes(files: TFile[]): Promise<void> {
		const deleted = await deleteNotes(this.app, files);
		const name =
			deleted.length === 1
				? (files.find((file) => file.path === deleted[0]?.path)?.basename ?? '1 note')
				: notesText(deleted.length);
		this.plugin.remember(undoStep(`Deleted ${name}`, { deleted }));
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
			const el = buttonsEl.createDiv({
				cls: 'clickable-icon nav-action-button',
				attr: { 'aria-label': label },
			});
			setIcon(el, icon);
			this.registerDomEvent(el, 'click', onClick);
			return el;
		};
		button('lucide-sort-asc', 'Change sort order', (evt) => showSortMenu(evt, this.plugin));
		this.compactButton = button('folder-minus', 'Compact folders', () => {
			void this.plugin.updateSettings((s) => ({ compactFolders: !s.compactFolders }), 'Toggled compact folders');
		});
		this.filterButton = button('filter', 'Filter folders', () => {
			void this.plugin.updateSettings((s) => ({ filterFolders: !s.filterFolders }), 'Toggled filter folders');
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
			this.input.onFolderClick(evt, row);
			return;
		}
		const noteEl = this.renderer.noteRowAt(target);
		const path = noteEl?.dataset.path;
		const file = path ? this.app.vault.getFileByPath(path) : null;
		if (!noteEl || !file) return;
		evt.preventDefault();
		this.input.onNoteClick(evt, noteEl, file);
	}

	private onContextMenu(evt: MouseEvent): void {
		const target = evt.target as HTMLElement;
		// A name being edited keeps the menu for cutting and pasting.
		if (this.rename.contains(target)) return;
		const noteEl = this.renderer.noteRowAt(target);
		const path = noteEl?.dataset.path;
		const file = path ? this.app.vault.getFileByPath(path) : null;
		if (noteEl && file) {
			evt.preventDefault();
			const selection = this.input.selectionFor(file.path);
			const items = this.input.itemsAt(noteEl);
			const actions: NoteActions = {
				delete: (files) => void this.deleteNotes(files),
				remember: (step) => this.plugin.remember(step),
				moveTo: () => this.chooseNoteTarget(items),
			};
			if (selection) {
				// Like the file explorer, which makes the new folder where the right-clicked note is.
				const place = this.noteTarget(noteEl);
				const parent = place === undefined || place === 'root' ? null : place.node;
				showNotesMenu(evt, this.app, selection, () => void this.newFolder(parent, items), actions);
			} else {
				this.input.clearSelection();
				// Wait for the menu to close, so it does not take the focus away from the name.
				showNoteMenu(evt, this.app, file, () => window.requestAnimationFrame(() => this.rename.start(noteEl, file)), actions);
			}
			return;
		}
		const row = this.renderer.folderRowAt(target);
		if (!this.tree) return;
		if (!row) {
			evt.preventDefault();
			this.input.clearSelection();
			showRootMenu(evt, this.createActions(null));
			return;
		}
		// Filter folders have no menu of their own, but should not show a default one either.
		evt.preventDefault();
		if (row.node.kind !== 'folder') return;
		const folders = this.input.foldersAt(row);
		const remove = { title: this.deleteTitle(folders), run: () => void this.deleteFolders(folders) };
		if (folders.length > 1) {
			showFoldersMenu(evt, remove);
			return;
		}
		this.input.clearSelection();
		const { node } = row;
		const tag = this.targetTag(node);
		showFolderMenu(evt, this.plugin, this.tree, node, {
			// Wait for the menu to close, so it does not take the focus away from the name.
			rename: () => window.requestAnimationFrame(() => this.startFolderRename(row)),
			delete: remove,
			create: isInsideFilter(node) ? undefined : this.createActions(node),
			makeCopy: () => void this.copyFolder(node),
			moveTo: () => this.moveFolder(node),
			search: this.searchAction(tag),
			bookmark: this.bookmarkAction(tag),
		});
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
