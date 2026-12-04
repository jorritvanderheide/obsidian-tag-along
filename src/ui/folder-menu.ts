import { type Menu, Notice } from 'obsidian';
import type { FolderNode, TagTree } from '../core/tree';
import type { PluginHost } from '../host';
import { IconModal } from './icon-modal';
import { explorerMenu, setSectionSubmenu } from './menu-bridge';

/** The icon chosen for a folder, looked up by the tags it stands for, deepest first. */
export function folderIcon(icons: Record<string, string>, tree: TagTree, node: FolderNode): string | undefined {
	return tree
		.sourceTags(node)
		.map((tag) => icons[tag])
		.find((icon) => icon !== undefined);
}

/**
 * Making things inside a tag folder, or at the top of the tree, like the New... items of the file
 * explorer. What other plugins make, such as a drawing, is added by `addOthers`.
 */
export interface CreateActions {
	newNote: () => void;
	newFolder: () => void;
	addOthers: (menu: Menu) => void;
}

/**
 * What the folder menu can do to the notes: these change notes, where the other items only change
 * settings. They follow the file explorer's menu of a folder, acting on the folder's tag.
 */
export interface FolderActions {
	rename: () => void;
	/** Deleting the folder's tag, or the tags of all selected folders. */
	delete: { title: string; run: () => void };
	/** Making things in the folder, where the folder takes them. */
	create?: CreateActions;
	/** Giving every note of the folder the folder's tag with -1 added. */
	makeCopy: () => void;
	/** Moving the folder into another tag folder, which changes the nesting of its tag. */
	moveTo: () => void;
	/** Searching the notes of the folder, when core Search is on. */
	search?: () => void;
	/** Bookmarking the folder in Tag Along, or removing that bookmark, when core Bookmarks is on. */
	bookmark?: { title: string; run: () => void };
}

/**
 * Shows the right-click menu of a tag folder: the items of a folder in the file explorer, acting on
 * its tag, then where it sits in the tree, its icon, and hiding it.
 */
export function showFolderMenu(
	evt: MouseEvent,
	plugin: PluginHost,
	tree: TagTree,
	node: FolderNode,
	actions: FolderActions,
): void {
	const menu = explorerMenu();
	if (actions.create) addCreateItems(menu, actions.create);
	menu.addItem((item) => item.setSection('action').setTitle('Make a copy').setIcon('lucide-files').onClick(actions.makeCopy));
	menu.addItem((item) =>
		item.setSection('action').setTitle('Move folder to...').setIcon('lucide-folder-tree').onClick(actions.moveTo),
	);
	const { bookmark, search } = actions;
	if (bookmark) {
		menu.addItem((item) => item.setSection('action').setTitle(bookmark.title).setIcon('lucide-bookmark').onClick(bookmark.run));
	}
	if (search) {
		menu.addItem((item) =>
			item.setSection('action').setTitle('Search in folder').setIcon('lucide-folder-search').onClick(search),
		);
	}
	addCopyItem(menu, tree, node);
	addFlatItem(menu, plugin, tree, node);
	addTopLevelItem(menu, plugin, tree, node);
	addPinItem(menu, plugin, tree, node);
	addSortOrderItem(menu, plugin, tree, node);
	addIconItems(menu, plugin, tree, node);
	addExclusiveItem(menu, plugin, tree, node);
	addFilterOnlyItem(menu, plugin, tree, node);
	addHideItem(menu, plugin, tree, node);
	menu.addItem((item) =>
		item.setSection('danger').setTitle('Rename...').setIcon('lucide-edit-3').onClick(actions.rename),
	);
	addDeleteItem(menu, actions.delete);
	menu.showAtMouseEvent(evt);
}

/** Shows the right-click menu of the empty space around the tree: the New... items of the file explorer. */
export function showRootMenu(evt: MouseEvent, actions: CreateActions): void {
	const menu = explorerMenu();
	addCreateItems(menu, actions);
	menu.showAtMouseEvent(evt);
}

function addCreateItems(menu: Menu, create: CreateActions): void {
	menu.addItem((item) => item.setSection('action-primary').setTitle('New note').setIcon('lucide-edit').onClick(create.newNote));
	menu.addItem((item) =>
		item.setSection('action-primary').setTitle('New folder').setIcon('lucide-folder-open').onClick(create.newFolder),
	);
	create.addOthers(menu);
}

/** Shows the right-click menu of several selected tag folders. */
export function showFoldersMenu(evt: MouseEvent, remove: FolderActions['delete']): void {
	const menu = explorerMenu();
	addDeleteItem(menu, remove);
	menu.showAtMouseEvent(evt);
}

function addDeleteItem(menu: Menu, remove: FolderActions['delete']): void {
	menu.addItem((item) =>
		item.setSection('danger').setTitle(remove.title).setIcon('lucide-trash-2').setWarning(true).onClick(remove.run),
	);
}

/** Copies the folder's tags, where the file explorer copies a folder's path. */
function addCopyItem(menu: Menu, tree: TagTree, node: FolderNode): void {
	const text = tree
		.pathTags(node)
		.map((tag) => `#${tag}`)
		.join(' ');
	setSectionSubmenu(menu, 'info.copy', 'Copy path', 'lucide-clipboard');
	menu.addItem((item) =>
		item
			.setSection('info.copy')
			.setTitle('Copy tags')
			.setIcon('copy')
			.onClick(async () => {
				await navigator.clipboard.writeText(text);
				new Notice(`Copied ${text}`);
			}),
	);
}

/** Lets a folder list every note below it instead of showing sub-folders, and go back. */
function addFlatItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const target = tree.sourceTags(node)[0];
	// Nothing to flatten in a folder that has no sub-folders.
	if (target === undefined || (!node.isFlat && tree.children(node).folders.length === 0)) return;
	menu.addItem((item) =>
		item
			.setTitle(node.isFlat ? 'Show sub-folders' : 'Flatten folder')
			.setIcon(node.isFlat ? 'folder-tree' : 'list')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					flatFolders: node.isFlat
						? s.flatFolders.filter((tag) => tag !== target)
						: [...s.flatFolders, target],
				}), `${node.isFlat ? 'Showed sub-folders of' : 'Flattened'} #${target}`);
			}),
	);
}

/** Lets a sub-tag folder move to the top level, and one that did move go back. */
function addTopLevelItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const moved = node.isTopLevel ? tree.tags.movedFrom(node.chain[0] ?? '') : [];
	if (moved.length > 0) {
		menu.addItem((item) =>
			item
				.setTitle('Move back into its parent')
				.setIcon('arrow-down-to-line')
				.onClick(() => {
					void plugin.updateSettings((s) => ({
						topLevelFolders: s.topLevelFolders.filter((tag) => !moved.includes(tag)),
					}), `Moved ${node.label} back into its parent`);
				}),
		);
		return;
	}
	// A sub-tag moves to the top of the tree with its own sub-tags, under its last name.
	const target = node.isTopLevel ? undefined : tree.tags.originalTag(node.chain[node.chain.length - 1] ?? '');
	if (!target) return;
	menu.addItem((item) =>
		item
			.setTitle('Move to top level')
			.setIcon('arrow-up-to-line')
			.onClick(() => void plugin.updateSettings((s) => ({ topLevelFolders: [...s.topLevelFolders, target] }), `Moved #${target} to the top level`)),
	);
}

/** Lets a folder be pinned below the folders that follow the sort order, and unpinned again. */
function addPinItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle(node.isPinned ? 'Unpin from the bottom' : 'Pin to bottom')
			.setIcon(node.isPinned ? 'pin-off' : 'pin')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					folderOrder: s.folderOrder.filter((ordered) => ordered !== tag),
					folderOrderEnd: node.isPinned
						? s.folderOrderEnd.filter((ordered) => ordered !== tag)
						: [...s.folderOrderEnd, tag],
				}), `${node.isPinned ? 'Unpinned' : 'Pinned'} #${tag}`);
			}),
	);
}

/** Lets a folder that was dragged into place follow the sort order again. */
function addSortOrderItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	// Several entries can end up at the same folder, e.g. once a moved tag merges with a plain one.
	const shown = node.chain[0];
	const placed = plugin.settings.folderOrder.filter((tag) => tree.tags.shownTag(tag) === shown);
	if (placed.length === 0) return;
	menu.addItem((item) =>
		item
			.setTitle('Follow sort order')
			.setIcon('arrow-up-down')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					folderOrder: s.folderOrder.filter((tag) => !placed.includes(tag)),
				}), `Put ${node.label} back in sort order`);
			}),
	);
}

function addIconItems(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const sources = tree.sourceTags(node);
	const current = sources.find((tag) => plugin.settings.folderIcons[tag] !== undefined);
	const target = current ?? sources[0];
	if (target === undefined) return;
	menu.addItem((item) =>
		item
			.setTitle(current ? 'Change icon...' : 'Set icon...')
			.setIcon('image')
			.onClick(() => {
				new IconModal(plugin.app, (icon) => {
					void plugin.updateSettings((s) => ({ folderIcons: { ...s.folderIcons, [target]: icon } }), `Set the icon of #${target}`);
				}).open();
			}),
	);
	if (current === undefined) return;
	menu.addItem((item) =>
		item
			.setTitle('Remove icon')
			.setIcon('image-off')
			.onClick(() => {
				void plugin.updateSettings((s) => {
					const rest = { ...s.folderIcons };
					delete rest[current];
					return { folderIcons: rest };
				}, `Removed the icon of #${current}`);
			}),
	);
}

/** Lets a folder keep its notes out of every other folder, and let them go again. */
function addExclusiveItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	// A compacted folder can be exclusive through any tag in its chain.
	const current = plugin.settings.exclusiveFolders.filter((tag) => {
		const shown = tree.tags.shownTag(tag);
		return shown !== undefined && node.chain.includes(shown);
	});
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle(current.length > 0 ? 'Show notes in all their folders' : 'Keep notes only here')
			.setIcon(current.length > 0 ? 'folder-open' : 'folder-lock')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					exclusiveFolders:
						current.length > 0
							? s.exclusiveFolders.filter((exclusive) => !current.includes(exclusive))
							: [...s.exclusiveFolders, tag],
				}), current.length > 0 ? `Showed the notes of ${node.label} in all their folders` : `Kept the notes of #${tag} only there`);
			}),
	);
}

/**
 * Lets a top-level folder show up only as a filter folder. Folders moved to the top level are never
 * offered as filters, so they cannot. Like a hidden folder, it cannot be right-clicked afterwards.
 */
function addFilterOnlyItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	if (!node.isTopLevel || tree.tags.movedFrom(node.chain[0] ?? '').length > 0) return;
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle('Show only as filter')
			.setIcon('filter')
			.onClick(() => {
				void plugin.updateSettings((s) => ({ filterOnlyFolders: [...s.filterOnlyFolders, tag] }), `Showed #${tag} only as a filter`);
				new Notice(`#${tag} is now filter-only. Undo in Settings.`);
			}),
	);
}

/** Hides a folder with its sub-folders. A hidden folder cannot be right-clicked, so say where it comes back. */
function addHideItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle('Hide folder')
			.setIcon('eye-off')
			.onClick(() => {
				void plugin.updateSettings((s) => ({ hiddenFolders: [...s.hiddenFolders, tag] }), `Hid #${tag}`);
				new Notice(`Hid #${tag}. Show it again in Settings.`);
			}),
	);
}
