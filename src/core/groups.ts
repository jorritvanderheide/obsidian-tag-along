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
 * The settings after `tag` (as stored in a group) leaves its group. A group left empty goes, with
 * the folder settings stored under its name, as `ungroup` does.
 */
export function leaveGroup(s: GroupedSettings, tag: string): Partial<GroupedSettings> {
	const member = normalizeTag(tag);
	const group = s.folderGroups.find((g) => g.tags.includes(member));
	const folderGroups = removeFromGroup(s.folderGroups, member);
	if (group === undefined || folderGroups.some((g) => g.name === group.name)) return { folderGroups };
	return { ...ungroup(s, group.name), folderGroups };
}

/** Whether a stored folder setting is the group `key`, or a folder inside it. */
function underGroup(tag: string, key: string): boolean {
	return tag === key || tag.startsWith(key + '/');
}

/**
 * The settings after the group `from` was renamed to `to`: the group, and every folder setting
 * stored under its name or a folder inside it, so its place, icon and the rest stay with it. Nothing changes when a group
 * named `to` exists already.
 */
export function renameGroup(s: GroupedSettings, from: string, to: string): Partial<GroupedSettings> {
	const oldKey = from.toLowerCase();
	const newKey = to.toLowerCase();
	if (s.folderGroups.some((group) => group.name.toLowerCase() === newKey && newKey !== oldKey)) return {};
	const rename = (tag: string) => (underGroup(tag, oldKey) ? newKey + tag.slice(oldKey.length) : tag);
	const patch: Partial<GroupedSettings> = {
		folderGroups: s.folderGroups.map((group) => (group.name.toLowerCase() === oldKey ? { ...group, name: to } : group)),
		folderIcons: Object.fromEntries(Object.entries(s.folderIcons).map(([tag, icon]) => [rename(tag), icon])),
	};
	for (const key of LISTS) patch[key] = s[key].map(rename);
	return patch;
}

/**
 * The settings after the group `name` is taken apart: its members are top-level folders again, and
 * the folder settings stored under its name, or under a folder inside it, go, since no folder has
 * that name any more. With `keepSettings`, for a group left out because a folder has its name, they
 * stay: they are that folder's now.
 */
export function ungroup(s: GroupedSettings, name: string, keepSettings = false): Partial<GroupedSettings> {
	const key = name.toLowerCase();
	const folderGroups = s.folderGroups.filter((group) => group.name.toLowerCase() !== key);
	// A group left out because a folder took its name: what is stored under the name is that folder's now.
	if (keepSettings) return { folderGroups };
	const patch: Partial<GroupedSettings> = {
		folderGroups,
		folderIcons: Object.fromEntries(Object.entries(s.folderIcons).filter(([tag]) => !underGroup(tag, key))),
	};
	for (const list of LISTS) patch[list] = s[list].filter((tag) => !underGroup(tag, key));
	return patch;
}
