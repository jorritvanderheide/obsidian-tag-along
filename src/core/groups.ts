import type { FolderGroup } from './tag-map';
import { normalizeTag } from './tags';

/** The folder settings a group's name can be in, because a group works as a folder there. */
export interface GroupedSettings {
	folderGroups: FolderGroup[];
	folderOrder: string[];
	folderOrderEnd: string[];
	flatFolders: string[];
	exclusiveFolders: string[];
	hiddenFolders: string[];
	folderIcons: Record<string, string>;
}

type ListKey = 'folderOrder' | 'folderOrderEnd' | 'flatFolders' | 'exclusiveFolders' | 'hiddenFolders';
const LISTS: readonly ListKey[] = ['folderOrder', 'folderOrderEnd', 'flatFolders', 'exclusiveFolders', 'hiddenFolders'];

/** The groups with `tag` (as written in notes) in the group `name`, made when there is none yet, and out of any other. */
export function addToGroup(groups: readonly FolderGroup[], name: string, tag: string): FolderGroup[] {
	const key = name.toLowerCase();
	const member = normalizeTag(tag);
	const without = removeFromGroup(groups, member);
	if (!without.some((group) => group.name.toLowerCase() === key)) return [...without, { name, tags: [member] }];
	return without.map((group) => (group.name.toLowerCase() === key ? { ...group, tags: [...group.tags, member] } : group));
}

/** The groups without `tag` (as written in notes). A group left empty goes. */
export function removeFromGroup(groups: readonly FolderGroup[], tag: string): FolderGroup[] {
	const member = normalizeTag(tag);
	return groups
		.map((group) => ({ ...group, tags: group.tags.filter((t) => t !== member) }))
		.filter((group) => group.tags.length > 0);
}

/**
 * The settings after the group `from` was renamed to `to`: the group, and every folder setting
 * stored under its name, so its place, icon and the rest stay with it. Nothing changes when a group
 * named `to` exists already.
 */
export function renameGroup(s: GroupedSettings, from: string, to: string): Partial<GroupedSettings> {
	const oldKey = from.toLowerCase();
	const newKey = to.toLowerCase();
	if (s.folderGroups.some((group) => group.name.toLowerCase() === newKey && newKey !== oldKey)) return {};
	const rename = (tag: string) => (tag === oldKey ? newKey : tag);
	const patch: Partial<GroupedSettings> = {
		folderGroups: s.folderGroups.map((group) => (group.name.toLowerCase() === oldKey ? { ...group, name: to } : group)),
		folderIcons: renameKey(s.folderIcons, oldKey, newKey),
	};
	for (const key of LISTS) patch[key] = s[key].map(rename);
	return patch;
}

/**
 * The settings after the group `name` is taken apart: its members are top-level folders again, and
 * the folder settings stored under its name go, since no folder has that name any more.
 */
export function ungroup(s: GroupedSettings, name: string): Partial<GroupedSettings> {
	const key = name.toLowerCase();
	const icons = { ...s.folderIcons };
	delete icons[key];
	const patch: Partial<GroupedSettings> = {
		folderGroups: s.folderGroups.filter((group) => group.name.toLowerCase() !== key),
		folderIcons: icons,
	};
	for (const list of LISTS) patch[list] = s[list].filter((tag) => tag !== key);
	return patch;
}

function renameKey(record: Record<string, string>, from: string, to: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(record)) result[key === from ? to : key] = value;
	return result;
}
