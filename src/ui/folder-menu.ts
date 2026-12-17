import { Menu, Notice } from 'obsidian';
import { addToGroup, leaveGroup, renameGroup, ungroup } from '../core/groups';
import type { FolderNode, TagTree } from '../core/tree';
import type { PluginHost } from '../host';
import { GroupModal, RenameGroupModal } from './group-modal';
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
	addGroupItems(menu, plugin, tree, node);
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
	// A group is no tag, so it has none to copy.
	if (text === '') return;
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
	if (!tree.canToggleFlat(node)) return;
	menu.addItem((item) =>
		item
			.setTitle(node.isFlat ? 'Show sub-folders' : 'Flatten folder')
			.setIcon(node.isFlat ? 'folder-tree' : 'list')
			.onClick(() => {
				void plugin.updateSettings((s) => tree.toggleFlat(node, s));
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
					void plugin.updateSettings((s) => {
						// Each moved tag leaves its group as Remove from group would, settings included.
						let next = { ...s };
						for (const tag of moved) next = { ...next, ...leaveGroup(next, tag) };
						return { ...next, topLevelFolders: s.topLevelFolders.filter((tag) => !moved.includes(tag)) };
					});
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

/**
 * A group gets renamed or taken apart; a folder in one leaves it; any other top-level folder can join
 * one, or start a new one. Groups only change Tag Along's settings, never a note.
 */
function addGroupItems(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	if (tree.isGroup(node)) {
		const name = tree.tags.groupName(node.chain[0] ?? '') ?? node.label;
		menu.addItem((item) =>
			item
				.setTitle('Rename group...')
				.setIcon('pencil')
				.onClick(() => {
					const others = plugin.settings.folderGroups.map((g) => g.name.toLowerCase()).filter((g) => g !== name.toLowerCase());
					const taken = (to: string) => tree.tags.nameTaken(to) || others.includes(to.toLowerCase());
					new RenameGroupModal(plugin.app, name, taken, (to) => void plugin.updateSettings((s) => renameGroup(s, name, to))).open();
				}),
		);
		menu.addItem((item) =>
			item
				.setTitle('Ungroup')
				.setIcon('ungroup')
				.onClick(() => void plugin.updateSettings((s) => ungroup(s, name))),
		);
	}
	const member = tree.groupMemberTag(node);
	if (member !== undefined) {
		menu.addItem((item) =>
			item
				.setTitle('Remove from group')
				.setIcon('folder-minus')
				.onClick(() => void plugin.updateSettings((s) => leaveGroup(s, member))),
		);
		return;
	}
	const tag = tree.groupableTag(node);
	if (tag === undefined) return;
	menu.addItem((item) =>
		item
			.setTitle('Add to group...')
			.setIcon('folder-plus')
			.onClick(() => {
				// A group left out because a folder took its name can't be joined.
				const existing = plugin.settings.folderGroups.map((group) => group.name).filter((name) => tree.tags.isGroup(name.toLowerCase()));
				new GroupModal(plugin.app, existing, (name) => tree.tags.nameTaken(name), (name) => {
					void plugin.updateSettings((s) => ({ folderGroups: addToGroup(s.folderGroups, name, tag) }));
				}).open();
			}),
	);
}

/** Lets a folder be pinned below the folders that follow the sort order, and unpinned again. */
function addPinItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	menu.addItem((item) =>
		item
			.setTitle(node.isPinned ? 'Unpin from the bottom' : 'Pin to bottom')
			.setIcon(node.isPinned ? 'pin-off' : 'pin')
			.onClick(() => {
				void plugin.updateSettings((s) => tree.togglePin(node, s));
			}),
	);
}

/** Lets a folder that was dragged into place follow the sort order again. */
function addSortOrderItem(menu: Menu, plugin: PluginHost, tree: TagTree, node: FolderNode): void {
	if (tree.levelEntries(node, plugin.settings.folderOrder).length === 0) return;
	menu.addItem((item) =>
		item
			.setTitle('Follow sort order')
			.setIcon('arrow-up-down')
			.onClick(() => {
				void plugin.updateSettings((s) => tree.followSortOrder(node, s));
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
	const exclusive = tree.exclusiveEntries(node, plugin.settings.exclusiveFolders).length > 0;
	menu.addItem((item) =>
		item
			.setTitle(exclusive ? 'Show notes in all their folders' : 'Keep notes only here')
			.setIcon(exclusive ? 'folder-open' : 'folder-lock')
			.onClick(() => {
				void plugin.updateSettings((s) => tree.toggleExclusive(node, s));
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
	const group = tree.isGroup(node) ? tree.tags.groupName(node.chain[0] ?? '') : undefined;
	menu.addItem((item) =>
		item
			.setTitle('Hide folder')
			.setIcon('eye-off')
			.onClick(() => {
				void plugin.updateSettings((s) => ({ hiddenFolders: [...s.hiddenFolders, tag] }));
				// A group is no tag, so it isn't named like one.
				new Notice(
					group === undefined
						? `#${tag} is hidden now. You can show it again in Settings → Tag Along → ${HIDDEN_FOLDERS}.`
						: `The group ${group} is hidden now. You can show it again in Settings → Tag Along → ${HIDDEN_FOLDERS}.`,
				);
			}),
	);
}
