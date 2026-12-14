import { Menu, Notice } from 'obsidian';
import type { FolderNode, TagTree } from '../core/tree';
import type { PluginHost } from '../host';
import { IconModal } from './icon-modal';
import { FILTER_ONLY_FOLDERS, HIDDEN_FOLDERS } from './settings-tab';

/** The icon chosen for a folder, looked up by the tags it stands for, deepest first. */
export function folderIcon(icons: Record<string, string>, tree: TagTree, node: FolderNode): string | undefined {
	return tree
		.sourceTags(node)
		.map((tag) => icons[tag])
		.find((icon) => icon !== undefined);
}

/** Shows the right-click menu of a tag folder: where it sits in the tree, its icon, and hiding it. */
export function showFolderMenu(evt: MouseEvent, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const menu = new Menu();
	addCopyItem(menu, tree, node);
	addFlatItem(menu, plugin, tree, node);
	addTopLevelItem(menu, plugin, tree, node);
	addPinItem(menu, plugin, tree, node);
	addSortOrderItem(menu, plugin, tree, node);
	addIconItems(menu, plugin, tree, node);
	addExclusiveItem(menu, plugin, tree, node);
	addFilterOnlyItem(menu, plugin, tree, node);
	addHideItem(menu, plugin, tree, node);
	menu.showAtMouseEvent(evt);
}

function addCopyItem(menu: Menu, tree: TagTree, node: FolderNode): void {
	const text = tree
		.pathTags(node)
		.map((tag) => `#${tag}`)
		.join(' ');
	menu.addItem((item) =>
		item
			.setSection('action')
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
	if (target === undefined || !tree.canToggleFlat(node)) return;
	menu.addItem((item) =>
		item
			.setTitle(node.isFlat ? 'Show sub-folders' : 'Flatten folder')
			.setIcon(node.isFlat ? 'folder-tree' : 'list')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					flatFolders: toggled(s.flatFolders, node.isFlat ? tree.flatEntries(node, s.flatFolders) : [], target),
				}));
			}),
	);
}

/** Lets a sub-tag folder move to the top level, and one that did move go back. */
function addTopLevelItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const moved = tree.movedInto(node);
	if (moved.length > 0) {
		menu.addItem((item) =>
			item
				.setTitle('Move back into its parent')
				.setIcon('arrow-down-to-line')
				.onClick(() => {
					void plugin.updateSettings((s) => ({
						topLevelFolders: s.topLevelFolders.filter((tag) => !moved.includes(tag)),
					}));
				}),
		);
		return;
	}
	const target = tree.movableTag(node);
	if (!target) return;
	menu.addItem((item) =>
		item
			.setTitle('Move to top level')
			.setIcon('arrow-up-to-line')
			.onClick(() => void plugin.updateSettings((s) => ({ topLevelFolders: [...s.topLevelFolders, target] }))),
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
					folderOrder: without(s.folderOrder, tree.levelEntries(node, s.folderOrder)),
					folderOrderEnd: toggled(s.folderOrderEnd, node.isPinned ? tree.levelEntries(node, s.folderOrderEnd) : [], tag),
				}));
			}),
	);
}

/** Lets a folder that was dragged into place follow the sort order again. */
function addSortOrderItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	const placed = tree.levelEntries(node, plugin.settings.folderOrder);
	if (placed.length === 0) return;
	menu.addItem((item) =>
		item
			.setTitle('Follow sort order')
			.setIcon('arrow-up-down')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					folderOrder: without(s.folderOrder, placed),
				}));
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
					void plugin.updateSettings((s) => ({ folderIcons: { ...s.folderIcons, [target]: icon } }));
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
				});
			}),
	);
}

/** Lets a folder keep its notes out of every other folder, and let them go again. */
function addExclusiveItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	// A compacted folder can be exclusive through any tag in its chain.
	const current = tree.tags.entriesFor(plugin.settings.exclusiveFolders, node.chain);
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle(current.length > 0 ? 'Show notes in all their folders' : 'Keep notes only here')
			.setIcon(current.length > 0 ? 'folder-open' : 'folder-lock')
			.onClick(() => {
				void plugin.updateSettings((s) => ({
					exclusiveFolders: toggled(s.exclusiveFolders, current, tag),
				}));
			}),
	);
}

/**
 * Lets a top-level folder show up only as a filter folder. Folders moved to the top level are never
 * offered as filters, so they cannot. Like a hidden folder, it cannot be right-clicked afterwards.
 */
function addFilterOnlyItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	if (!tree.canBeFilterOnly(node)) return;
	const tag = tree.levelTag(node);
	menu.addItem((item) =>
		item
			.setTitle('Show only as filter')
			.setIcon('filter')
			.onClick(() => {
				void plugin.updateSettings((s) => ({ filterOnlyFolders: [...s.filterOnlyFolders, tag] }));
				new Notice(`#${tag} now only shows up as a filter folder. You can undo this in Settings → Tag Along → ${FILTER_ONLY_FOLDERS}.`);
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
				void plugin.updateSettings((s) => ({ hiddenFolders: [...s.hiddenFolders, tag] }));
				new Notice(`#${tag} is hidden now. You can show it again in Settings → Tag Along → ${HIDDEN_FOLDERS}.`);
			}),
	);
}

/** What a menu item that turns a setting on or off stores: `list` without `present`, or, when none is there, with `value` added. */
function toggled(list: readonly string[], present: readonly string[], value: string): string[] {
	return present.length > 0 ? without(list, present) : [...list, value];
}

function without(list: readonly string[], entries: readonly string[]): string[] {
	return list.filter((entry) => !entries.includes(entry));
}
