import { trimSlashes } from './core/paths';
import { FOLDER_SORTS, type FolderSort, NOTE_SORTS, type NoteSort } from './core/sort';
import type { FolderGroup } from './core/tag-map';
import { lastSegment, namespaceOf, normalizeTag } from './core/tags';

/** Bump when stored settings change shape, and add a step to `upgrades`. */
export const SETTINGS_VERSION = 4;

export interface TagAlongSettings {
	version: typeof SETTINGS_VERSION;
	noteSort: NoteSort;
	folderSort: FolderSort;
	showNoteTitles: boolean;
	showNoteCount: boolean;
	compactFolders: boolean;
	filterFolders: boolean;
	showUntagged: boolean;
	/**
	 * Whether a folder at the top of the tree is headed by a label: its name in small capitals,
	 * staying at the top of the pane. Off shows it as a folder like the ones under it, which is
	 * how every folder looked up to 2.7.0 and what a vault of many unnested tags wants.
	 */
	folderLabels: boolean;
	openTagsInExplorer: boolean;
	hiddenFolders: string[];
	/** Top-level tags shown only as filter folders, not as folders of their own. */
	filterOnlyFolders: string[];
	/** Sub-tags that get a top-level folder of their own, as written in notes. */
	topLevelFolders: string[];
	/** Folders whose notes appear nowhere else in the tree, as written in notes. */
	exclusiveFolders: string[];
	/** Folders that list every note below them instead of showing sub-folders, as written in notes. */
	flatFolders: string[];
	/** Folders put in order by hand, shown before the ones left to the sort order, as written in notes. */
	folderOrder: string[];
	/** Folders put in order by hand, shown after the ones left to the sort order, as written in notes. */
	folderOrderEnd: string[];
	/** Icon ids by tag, as written in notes. */
	folderIcons: Record<string, string>;
	/**
	 * Top-level folders shown together inside a folder of their own, a group. Members are tags as
	 * written in notes; the group's name works as a folder in the other folder settings.
	 */
	folderGroups: FolderGroup[];
	includedFolders: string[];
	excludedFolders: string[];
	excludedTags: string[];
}

export const DEFAULT_SETTINGS: TagAlongSettings = {
	version: SETTINGS_VERSION,
	noteSort: 'name-asc',
	folderSort: 'name-asc',
	showNoteTitles: true,
	showNoteCount: false,
	compactFolders: true,
	filterFolders: true,
	showUntagged: false,
	folderLabels: true,
	openTagsInExplorer: false,
	hiddenFolders: [],
	filterOnlyFolders: [],
	topLevelFolders: [],
	exclusiveFolders: [],
	flatFolders: [],
	folderOrder: [],
	folderOrderEnd: [],
	folderIcons: {},
	folderGroups: [],
	includedFolders: [],
	excludedFolders: [],
	excludedTags: [],
};

type Raw = Record<string, unknown>;

/** New values for some settings. Values are validated, so they may come straight from the UI. */
export type SettingsPatch = Partial<Record<keyof TagAlongSettings, unknown>>;

/** A patch, or a function that builds one from the settings at the moment the change is saved. */
export type SettingsChange = SettingsPatch | ((current: TagAlongSettings) => SettingsPatch);

/** Turns a setting that is on or off the other way, as the toolbar buttons and their commands do. */
export function toggle(key: 'compactFolders' | 'filterFolders'): SettingsChange {
	return (current) => ({ [key]: !current[key] });
}

export function applySettingsChange(current: TagAlongSettings, change: SettingsChange): TagAlongSettings {
	const patch = typeof change === 'function' ? change(current) : change;
	return migrateSettings({ ...current, ...patch });
}

/** Each step turns stored data of version `n` into data of version `n + 1`. 1.x data has no version. */
const upgrades: Record<number, (raw: Raw) => Raw> = {
	1: fromVersion1,
	2: fromVersion2,
	3: fromVersion3,
};

/**
 * Turns whatever is stored in data.json into valid settings, upgrading older data step by step.
 * Data from a newer version is read as the current version: known settings are kept.
 */
export function migrateSettings(data: unknown): TagAlongSettings {
	let source: Raw = isRecord(data) ? data : {};
	let version = typeof source.version === 'number' ? source.version : 1;
	for (; version < SETTINGS_VERSION; version++) {
		source = upgrades[version]?.(source) ?? {};
	}
	const d = DEFAULT_SETTINGS;
	const folderOrder = tags(source.folderOrder);
	return {
		version: SETTINGS_VERSION,
		noteSort: oneOf(NOTE_SORTS, source.noteSort, d.noteSort),
		folderSort: oneOf(FOLDER_SORTS, source.folderSort, d.folderSort),
		showNoteTitles: bool(source.showNoteTitles, d.showNoteTitles),
		showNoteCount: bool(source.showNoteCount, d.showNoteCount),
		compactFolders: bool(source.compactFolders, d.compactFolders),
		filterFolders: bool(source.filterFolders, d.filterFolders),
		showUntagged: bool(source.showUntagged, d.showUntagged),
		folderLabels: bool(source.folderLabels, d.folderLabels),
		openTagsInExplorer: bool(source.openTagsInExplorer, d.openTagsInExplorer),
		hiddenFolders: tags(source.hiddenFolders),
		filterOnlyFolders: topLevelTags(source.filterOnlyFolders),
		topLevelFolders: subTags(source.topLevelFolders),
		exclusiveFolders: tags(source.exclusiveFolders),
		flatFolders: tags(source.flatFolders),
		folderOrder,
		// A folder is kept first or kept last, never both.
		folderOrderEnd: tags(source.folderOrderEnd).filter((tag) => !folderOrder.includes(tag)),
		folderIcons: icons(source.folderIcons),
		folderGroups: groups(source.folderGroups),
		includedFolders: folders(source.includedFolders),
		excludedFolders: folders(source.excludedFolders),
		excludedTags: tags(source.excludedTags),
	};
}

/** Maps 1.x setting names onto the current ones. Settings that were removed are dropped. */
function fromVersion1(raw: Raw): Raw {
	const result: Raw = {
		showNoteTitles: raw.useTitle,
		showNoteCount: raw.showItemCount,
		showUntagged: raw.expandUntaggedToRoot,
		openTagsInExplorer: raw.overrideTagClicking,
		noteSort: typeof raw.sortType === 'string' ? V1_NOTE_SORTS[raw.sortType] : undefined,
		folderSort: typeof raw.sortTypeTag === 'string' ? V1_FOLDER_SORTS[raw.sortTypeTag] : undefined,
		// Notes with archive tags were kept out of every folder but their archive tag.
		exclusiveFolders: commaList(raw.archiveTags),
		excludedTags: commaList(raw.ignoreDocTags),
		pinnedFolders: raw.pinnedFolders,
		folderIcons: raw.tagIcons,
		// "Hide tags" only hid folders, not notes.
		hiddenFolders: commaList(raw.ignoreTags),
		includedFolders: commaList(raw.targetFolders),
		excludedFolders: commaList(raw.ignoreFolders),
	};
	if (typeof raw.doNotSimplifyTags === 'boolean') result.compactFolders = !raw.doNotSimplifyTags;
	// 1.x "isolate namespaces" hid the cross-namespace folders.
	if (typeof raw.namespacedTagGuard === 'boolean') result.filterFolders = !raw.namespacedTagGuard;
	return result;
}

/**
 * Pinning split in two: sub-tags that move to the top level, and the order folders are shown in.
 * A pin did both, so it becomes an entry in each, under the name its folder is shown with.
 */
function fromVersion2(raw: Raw): Raw {
	const pinned = tags(raw.pinnedFolders);
	return {
		...raw,
		topLevelFolders: pinned.filter((tag) => tag.includes('/')),
		folderOrder: pinned.map(lastSegment),
	};
}

/**
 * The folder order went by the name a folder is shown with; it now goes by the tag it comes from,
 * like the other folder settings. Only folders moved to the top level are shown under another name,
 * so those entries get their old parent back. Two moved tags can share a name; the first one wins.
 */
function fromVersion3(raw: Raw): Raw {
	const sources = new Map<string, string>();
	for (const tag of subTags(raw.topLevelFolders)) {
		const name = lastSegment(tag);
		if (!sources.has(name)) sources.set(name, tag);
	}
	const toSource = (tag: string) => {
		const name = namespaceOf(tag);
		const source = sources.get(name);
		return source === undefined ? tag : source + tag.slice(name.length);
	};
	return {
		...raw,
		folderOrder: tags(raw.folderOrder).map(toSource),
		folderOrderEnd: tags(raw.folderOrderEnd).map(toSource),
	};
}

// 1.x also sorted by full path; that is now sorted by name.
const V1_NOTE_SORTS: Record<string, NoteSort> = {
	DISPNAME_ASC: 'name-asc',
	DISPNAME_DESC: 'name-desc',
	NAME_ASC: 'name-asc',
	NAME_DESC: 'name-desc',
	FULLPATH_ASC: 'name-asc',
	FULLPATH_DESC: 'name-desc',
	MTIME_ASC: 'modified-asc',
	MTIME_DESC: 'modified-desc',
	CTIME_ASC: 'created-asc',
	CTIME_DESC: 'created-desc',
};

const V1_FOLDER_SORTS: Record<string, FolderSort> = {
	NAME_ASC: 'name-asc',
	NAME_DESC: 'name-desc',
	ITEMS_ASC: 'count-asc',
	ITEMS_DESC: 'count-desc',
};

function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
	return options.find((option) => option === value) ?? fallback;
}

function isRecord(value: unknown): value is Raw {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bool(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function tags(value: unknown): string[] {
	return unique(strings(value).map(normalizeTag));
}

/** Only sub-tags can be moved to the top level; a top-level tag is already there. */
function subTags(value: unknown): string[] {
	return tags(value).filter((tag) => tag.includes('/'));
}

/** Filter folders go by top-level tag, so only those can be filter-only. */
function topLevelTags(value: unknown): string[] {
	return tags(value).filter((tag) => !tag.includes('/'));
}

/**
 * Folder groups as stored: a name, and the tags in it. The name is kept as typed, without a `#` or
 * slashes, which would make it a path; a group named like an earlier one is dropped. A tag is in one
 * group at most, the first, and a group left without tags is dropped.
 */
export function groups(value: unknown): FolderGroup[] {
	if (!Array.isArray(value)) return [];
	const result: FolderGroup[] = [];
	const names = new Set<string>();
	const taken = new Set<string>();
	for (const entry of value) {
		if (!isRecord(entry) || typeof entry.name !== 'string') continue;
		const name = groupName(entry.name);
		const key = name.toLowerCase();
		if (name === '' || names.has(key)) continue;
		const members = tags(entry.tags).filter((tag) => !taken.has(tag));
		if (members.length === 0) continue;
		names.add(key);
		for (const tag of members) taken.add(tag);
		result.push({ name, tags: members });
	}
	return result;
}

/** A group's name as typed into a setting or a prompt: no `#` in front, and a slash becomes a dash. */
export function groupName(typed: string): string {
	return typed.trim().replace(/^#+/, '').replace(/\//g, '-').trim();
}

function icons(value: unknown): Record<string, string> {
	const result: Record<string, string> = {};
	if (!isRecord(value)) return result;
	for (const [tag, icon] of Object.entries(value)) {
		const key = normalizeTag(tag);
		if (key !== '' && typeof icon === 'string' && icon !== '') result[key] = icon;
	}
	return result;
}

function folders(value: unknown): string[] {
	return unique(strings(value).map((f) => trimSlashes(f.trim())));
}

function commaList(value: unknown): string[] {
	return typeof value === 'string' ? value.split(/[,\n]/) : [];
}

function unique(values: string[]): string[] {
	return [...new Set(values.filter((v) => v !== ''))];
}
