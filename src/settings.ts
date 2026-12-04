import { FOLDER_SORTS, type FolderSort, NOTE_SORTS, type NoteSort } from './core/sort';
import { swapPrefix } from './core/retag';
import { TAG_FORMATS, type TagFormat } from './core/tag-format';
import { isTagOrChild, namespaceOf, normalizeTag } from './core/tags';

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
	openTagsInExplorer: boolean;
	/** Where and how tags added from the tree are written in notes. */
	tagFormat: TagFormat;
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
	/** Folders made in Tag Along, shown even while no note has their tag. Kept until deleted. */
	emptyFolders: string[];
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
	openTagsInExplorer: false,
	tagFormat: 'frontmatter-inline',
	hiddenFolders: [],
	filterOnlyFolders: [],
	topLevelFolders: [],
	exclusiveFolders: [],
	flatFolders: [],
	folderOrder: [],
	folderOrderEnd: [],
	folderIcons: {},
	emptyFolders: [],
	includedFolders: [],
	excludedFolders: [],
	excludedTags: [],
};

type Raw = Record<string, unknown>;

/** New values for some settings. Values are validated, so they may come straight from the UI. */
export type SettingsPatch = Partial<Record<keyof TagAlongSettings, unknown>>;

/** A patch, or a function that builds one from the settings at the moment the change is saved. */
export type SettingsChange = SettingsPatch | ((current: TagAlongSettings) => SettingsPatch);

export function applySettingsChange(current: TagAlongSettings, change: SettingsChange): TagAlongSettings {
	const patch = typeof change === 'function' ? change(current) : change;
	return migrateSettings({ ...current, ...patch });
}

/**
 * The folder settings after the tag `from` was renamed to `to` in the notes: every setting that
 * points at it, or at a tag below it, follows. Settings are stored as tags as written in notes.
 */
export function renameTagSettings(current: TagAlongSettings, from: string, to: string): SettingsPatch {
	const rename = (tag: string) => swapPrefix(tag, from, to) ?? tag;
	return { ...mapFolderSettings(current, rename), excludedTags: current.excludedTags.map(rename) };
}

/**
 * The folder settings after the tags `tags` were deleted from the notes: settings for them, and for the
 * tags below them, are dropped. Excluded tags stay, as they say which notes to leave out, not a folder.
 */
export function deleteTagSettings(current: TagAlongSettings, tags: string[]): SettingsPatch {
	const deleted = tags.map(normalizeTag);
	return mapFolderSettings(current, (t) =>
		deleted.some((tag) => isTagOrChild(normalizeTag(t), tag)) ? undefined : t,
	);
}

/**
 * Lets go of empty folders that a note now has the tag of, or a tag below: from then on they are
 * ordinary folders, which go away with their last note. `noteTags` are the tags of the notes, in any
 * case, with or without `#`. Empty when nothing changes.
 */
export function dropUsedEmptyFolders(current: TagAlongSettings, noteTags: Iterable<string>): SettingsPatch {
	if (current.emptyFolders.length === 0) return {};
	const used = [...noteTags].map(normalizeTag);
	const kept = current.emptyFolders.filter((folder) => {
		const tag = normalizeTag(folder);
		return !used.some((noteTag) => isTagOrChild(noteTag, tag));
	});
	return kept.length === current.emptyFolders.length ? {} : { emptyFolders: kept };
}

/** Every setting that points at a folder, with each tag mapped; undefined drops the entry. */
function mapFolderSettings(current: TagAlongSettings, map: (tag: string) => string | undefined): SettingsPatch {
	const list = (tags: string[]) => tags.map(map).filter((tag): tag is string => tag !== undefined);
	const icons: Record<string, string> = {};
	for (const [tag, icon] of Object.entries(current.folderIcons)) {
		const mapped = map(tag);
		if (mapped !== undefined) icons[mapped] = icon;
	}
	return {
		hiddenFolders: list(current.hiddenFolders),
		filterOnlyFolders: list(current.filterOnlyFolders),
		topLevelFolders: list(current.topLevelFolders),
		exclusiveFolders: list(current.exclusiveFolders),
		flatFolders: list(current.flatFolders),
		folderOrder: list(current.folderOrder),
		folderOrderEnd: list(current.folderOrderEnd),
		folderIcons: icons,
		emptyFolders: list(current.emptyFolders),
	};
}

/** The settings a change touched, with their values before and after it. */
export interface SettingsUndo {
	before: SettingsPatch;
	after: SettingsPatch;
}

/** What undoing the change from `before` to `after` needs, or undefined when nothing changed. */
export function settingsUndo(before: TagAlongSettings, after: TagAlongSettings): SettingsUndo | undefined {
	const undo: SettingsUndo = { before: {}, after: {} };
	for (const key of Object.keys(after) as (keyof TagAlongSettings)[]) {
		if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
		undo.before[key] = before[key];
		undo.after[key] = after[key];
	}
	return Object.keys(undo.after).length === 0 ? undefined : undo;
}

/**
 * The patch that undoes a change: the old value of each setting it touched. A setting that changed
 * again since keeps its newer value.
 */
export function revertSettings(current: TagAlongSettings, undo: SettingsUndo): SettingsPatch {
	const patch: SettingsPatch = {};
	for (const key of Object.keys(undo.after) as (keyof TagAlongSettings)[]) {
		if (JSON.stringify(current[key]) === JSON.stringify(undo.after[key])) patch[key] = undo.before[key];
	}
	return patch;
}

/**
 * The patch that redoes an undone change: the new value of each setting it touched. A setting that
 * changed again since the undo keeps its newer value.
 */
export function reapplySettings(current: TagAlongSettings, undo: SettingsUndo): SettingsPatch {
	return revertSettings(current, { before: undo.after, after: undo.before });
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
		openTagsInExplorer: bool(source.openTagsInExplorer, d.openTagsInExplorer),
		tagFormat: oneOf(TAG_FORMATS, source.tagFormat, d.tagFormat),
		hiddenFolders: tags(source.hiddenFolders),
		filterOnlyFolders: topLevelTags(source.filterOnlyFolders),
		topLevelFolders: subTags(source.topLevelFolders),
		exclusiveFolders: tags(source.exclusiveFolders),
		flatFolders: tags(source.flatFolders),
		folderOrder,
		// A folder is kept first or kept last, never both.
		folderOrderEnd: tags(source.folderOrderEnd).filter((tag) => !folderOrder.includes(tag)),
		folderIcons: icons(source.folderIcons),
		emptyFolders: spelledTags(source.emptyFolders),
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

/** Tags as they are spelled, without `#` or slashes at the ends; the first spelling of each tag wins. */
function spelledTags(value: unknown): string[] {
	const seen = new Set<string>();
	return strings(value)
		.map((tag) => tag.trim().replace(/^#/, '').replace(/^\/+|\/+$/g, ''))
		.filter((tag) => {
			const key = normalizeTag(tag);
			if (tag === '' || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
}

/** Only sub-tags can be moved to the top level; a top-level tag is already there. */
function subTags(value: unknown): string[] {
	return tags(value).filter((tag) => tag.includes('/'));
}

/** Filter folders go by top-level tag, so only those can be filter-only. */
function topLevelTags(value: unknown): string[] {
	return tags(value).filter((tag) => !tag.includes('/'));
}

/** The last level of a tag: the name its folder gets at the top level. */
function lastSegment(tag: string): string {
	return tag.slice(tag.lastIndexOf('/') + 1);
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
	return unique(strings(value).map((f) => f.trim().replace(/^\/+|\/+$/g, '')));
}

function commaList(value: unknown): string[] {
	return typeof value === 'string' ? value.split(/[,\n]/) : [];
}

function unique(values: string[]): string[] {
	return [...new Set(values.filter((v) => v !== ''))];
}
