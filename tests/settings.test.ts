import { describe, expect, it } from 'vitest';
import {
	applySettingsChange,
	DEFAULT_SETTINGS,
	deleteTagSettings,
	dropUsedEmptyFolders,
	migrateSettings,
	reapplySettings,
	renameTagSettings,
	revertSettings,
	SETTINGS_VERSION,
	settingsUndo,
} from '../src/settings';

describe('migrateSettings', () => {
	it('returns defaults when nothing is stored', () => {
		expect(migrateSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(migrateSettings(undefined)).toEqual(DEFAULT_SETTINGS);
	});

	it('reads settings from a newer version as current ones, not as 1.x', () => {
		const future = { version: SETTINGS_VERSION + 1, showNoteCount: true, folderOrder: ['foo'], useTitle: false, newThing: 1 };
		expect(migrateSettings(future)).toEqual({ ...DEFAULT_SETTINGS, showNoteCount: true, folderOrder: ['foo'] });
	});

	it('keeps valid current settings and repairs invalid values', () => {
		const stored = {
			...DEFAULT_SETTINGS,
			showNoteCount: true,
			filterFolders: 'yes',
			noteSort: 'modified-desc',
			folderSort: 'sideways',
			excludedTags: ['#Archived/', 'archived', 3],
			hiddenFolders: ['#Foo', 'foo/Bar/', 'foo'],
			filterOnlyFolders: ['#Status/', 'status', 'foo/bar'],
			topLevelFolders: ['#Foo/Bar/', 'foo', 'foo/bar'],
			exclusiveFolders: ['#Inbox/', 'inbox'],
			flatFolders: ['#Foo/Bar', 'foo/bar', 3],
			folderOrder: ['#Bar', 'bar', 'foo/qux'],
			folderOrderEnd: ['#Baz', 'foo/qux'],
			folderIcons: { '#Foo/': 'star', bar: 3, '': 'x', baz: '' },
			includedFolders: ['Notes/'],
			excludedFolders: ['/Templates/', ''],
		};
		expect(migrateSettings(stored)).toEqual({
			...DEFAULT_SETTINGS,
			noteSort: 'modified-desc',
			showNoteCount: true,
			excludedTags: ['archived'],
			hiddenFolders: ['foo', 'foo/bar'],
			filterOnlyFolders: ['status'],
			topLevelFolders: ['foo/bar'],
			exclusiveFolders: ['inbox'],
			flatFolders: ['foo/bar'],
			folderOrder: ['bar', 'foo/qux'],
			// A folder kept first is not kept last as well.
			folderOrderEnd: ['baz'],
			folderIcons: { foo: 'star' },
			includedFolders: ['Notes'],
			excludedFolders: ['Templates'],
		});
	});

	it('splits 2.0 pinned folders into moved folders and an order', () => {
		const stored = { version: 2, pinnedFolders: ['status', 'Domain/Coding', 'domain/phd'], showNoteCount: true };
		expect(migrateSettings(stored)).toEqual({
			...DEFAULT_SETTINGS,
			showNoteCount: true,
			topLevelFolders: ['domain/coding', 'domain/phd'],
			// The order went by the name a folder is shown with until version 4, which gave the parent back.
			folderOrder: ['status', 'domain/coding', 'domain/phd'],
		});
	});

	it('gives folders in the order their parent back, once they are shown at the top level', () => {
		const stored = {
			version: 3,
			topLevelFolders: ['literature/finished', 'source/finished'],
			folderOrder: ['inbox', 'finished/2024', 'domain'],
			folderOrderEnd: ['Finished'],
		};
		expect(migrateSettings(stored)).toEqual({
			...DEFAULT_SETTINGS,
			topLevelFolders: ['literature/finished', 'source/finished'],
			// Two moved tags share the name "finished"; the first one wins.
			folderOrder: ['inbox', 'literature/finished/2024', 'domain'],
			folderOrderEnd: ['literature/finished'],
		});
	});

	it('maps the 1.x sort orders', () => {
		const sorts = (sortType: string, sortTypeTag: string) => {
			const { noteSort, folderSort } = migrateSettings({ sortType, sortTypeTag });
			return [noteSort, folderSort];
		};
		expect(sorts('DISPNAME_DESC', 'ITEMS_DESC')).toEqual(['name-desc', 'count-desc']);
		expect(sorts('FULLPATH_ASC', 'ITEMS_ASC')).toEqual(['name-asc', 'count-asc']);
		expect(sorts('CTIME_ASC', 'NAME_DESC')).toEqual(['created-asc', 'name-desc']);
		expect(sorts('nonsense', 'nonsense')).toEqual(['name-asc', 'name-asc']);
	});

	it('turns filter folders off when 1.x isolated namespaces', () => {
		expect(migrateSettings({ namespacedTagGuard: true, filterFolderDepth: 2 }).filterFolders).toBe(false);
		expect(migrateSettings({ namespacedTagGuard: false }).filterFolders).toBe(true);
	});

});

/**
 * data.json as released versions saved it, taken from their tags, with every key they wrote.
 * Whenever the stored shape changes, add a fixture for the last release before the change,
 * named after that version, and a test of what it becomes. See docs/compatibility.md.
 *
 * 1.1.0 saved the same shape as 1.1.1, 2.1.0 and 2.2.0 the same as 2.0.0. 2.3.0 added
 * exclusiveFolders and 2.4.0 filterOnlyFolders; 2.4.0 to 2.5.1 saved the same shape.
 * No release saved version 2 or 3: 1.x saved no version, and 2.0.0 already saved 4.
 */
describe('settings saved by released versions', () => {
	// Tag Explorer 1.1.1: its settings, plus the open folders, which 1.x kept in data.json.
	const v1_1_1 = {
		displayMethod: 'NAME',
		alwaysOpen: true,
		ignoreDocTags: 'draft, private',
		ignoreTags: 'source, domain/old',
		ignoreFolders: 'Templates,\nArchive',
		targetFolders: 'Notes, Journal/',
		sortType: 'MTIME_DESC',
		sortTypeTag: 'NAME_ASC',
		hideItems: 'ALL_EXCEPT_BOTTOM',
		scanDelay: 250,
		useTitle: false,
		frontmatterKey: 'title',
		namespacedTagGuard: false,
		useFrontmatterTagsForNewNotes: false,
		doNotSimplifyTags: true,
		overrideTagClicking: true,
		archiveTags: 'status/archived',
		expandUntaggedToRoot: true,
		disableDragging: false,
		pinnedFolders: ['Coding', 'domain/phd'],
		tagIcons: { Coding: 'code', empty: '' },
		showItemCount: true,
		filterFolderDepth: 2,
		expandedTags: ['domain/'],
	};

	const v2_0_0 = {
		version: 4,
		noteSort: 'modified-desc',
		folderSort: 'count-desc',
		showNoteTitles: false,
		showNoteCount: true,
		compactFolders: false,
		filterFolders: false,
		showUntagged: true,
		openTagsInExplorer: true,
		hiddenFolders: ['source'],
		topLevelFolders: ['domain/coding'],
		flatFolders: ['journal'],
		folderOrder: ['domain/coding', 'status'],
		folderOrderEnd: ['archive'],
		folderIcons: { 'domain/coding': 'code' },
		includedFolders: ['Notes'],
		excludedFolders: ['Templates'],
		excludedTags: ['draft'],
	};

	const v2_5_1 = {
		version: 4,
		noteSort: 'created-asc',
		folderSort: 'modified-desc',
		showNoteTitles: true,
		showNoteCount: false,
		compactFolders: true,
		filterFolders: true,
		showUntagged: false,
		openTagsInExplorer: false,
		hiddenFolders: ['source'],
		filterOnlyFolders: ['status'],
		topLevelFolders: ['domain/coding'],
		exclusiveFolders: ['inbox'],
		flatFolders: ['journal'],
		folderOrder: ['domain/coding/rust', 'inbox'],
		folderOrderEnd: ['archive'],
		folderIcons: { inbox: 'inbox' },
		includedFolders: [],
		excludedFolders: ['Templates'],
		excludedTags: ['draft'],
	};

	it('upgrades 1.1.1', () => {
		expect(migrateSettings(v1_1_1)).toEqual({
			version: SETTINGS_VERSION,
			showNoteTitles: false,
			showNoteCount: true,
			compactFolders: false,
			filterFolders: true,
			showUntagged: true,
			noteSort: 'modified-desc',
			folderSort: 'name-asc',
			openTagsInExplorer: true,
			tagFormat: 'frontmatter-inline',
			emptyFolders: [],
			excludedTags: ['draft', 'private'],
			exclusiveFolders: ['status/archived'],
			hiddenFolders: ['source', 'domain/old'],
			filterOnlyFolders: [],
			// A pin moved a sub-tag to the top level and put it first.
			topLevelFolders: ['domain/phd'],
			folderOrder: ['coding', 'domain/phd'],
			flatFolders: [],
			folderOrderEnd: [],
			folderIcons: { coding: 'code' },
			includedFolders: ['Notes', 'Journal'],
			excludedFolders: ['Templates', 'Archive'],
		});
	});

	it('keeps 2.0.0 settings, with the settings added since empty', () => {
		expect(migrateSettings(v2_0_0)).toEqual({
			...v2_0_0,
			filterOnlyFolders: [],
			exclusiveFolders: [],
			tagFormat: 'frontmatter-inline',
			emptyFolders: [],
		});
	});

	it('keeps 2.5.1 settings, with the settings added since at their defaults', () => {
		expect(migrateSettings(v2_5_1)).toEqual({ ...v2_5_1, tagFormat: 'frontmatter-inline', emptyFolders: [] });
	});
});

describe('applySettingsChange', () => {
	it('applies a patch and validates the result', () => {
		const next = applySettingsChange(DEFAULT_SETTINGS, { folderOrder: ['#Foo'], showNoteCount: 'yes' });
		expect(next).toEqual({ ...DEFAULT_SETTINGS, folderOrder: ['foo'] });
	});

	it('passes the current settings to a change function', () => {
		const current = { ...DEFAULT_SETTINGS, folderIcons: { foo: 'star' } };
		const next = applySettingsChange(current, (s) => ({ folderIcons: { ...s.folderIcons, bar: 'book' } }));
		expect(next.folderIcons).toEqual({ foo: 'star', bar: 'book' });
	});
});

describe('emptyFolders', () => {
	it('starts empty and keeps valid tags', () => {
		expect(DEFAULT_SETTINGS.emptyFolders).toEqual([]);
		expect(migrateSettings({ version: SETTINGS_VERSION, emptyFolders: ['#Ideas', 3, ''] }).emptyFolders).toEqual(['Ideas']);
	});

	it('follows a renamed tag and goes with a deleted one', () => {
		const current = { ...DEFAULT_SETTINGS, emptyFolders: ['notes/new', 'other'] };
		expect(applySettingsChange(current, renameTagSettings(current, 'notes', 'dev')).emptyFolders).toEqual(['dev/new', 'other']);
		expect(applySettingsChange(current, deleteTagSettings(current, ['notes'])).emptyFolders).toEqual(['other']);
	});

	it('lets go of a folder once a note has its tag, or a tag below it, ignoring case', () => {
		const current = { ...DEFAULT_SETTINGS, emptyFolders: ['Ideas', 'a', 'a/b', 'notes/new', 'other'] };
		expect(dropUsedEmptyFolders(current, ['#ideas', 'A/B/c', 'notes'])).toEqual({ emptyFolders: ['notes/new', 'other'] });
	});

	it('changes nothing while no note has the tag', () => {
		const current = { ...DEFAULT_SETTINGS, emptyFolders: ['notes/new'] };
		expect(dropUsedEmptyFolders(current, ['notes', 'notes/newer'])).toEqual({});
	});
});

describe('renameTagSettings', () => {
	it('renames a tag and the tags below it in every folder setting', () => {
		const current = {
			...DEFAULT_SETTINGS,
			hiddenFolders: ['notes/secret'],
			filterOnlyFolders: ['notes'],
			topLevelFolders: ['notes/sub'],
			exclusiveFolders: ['notes'],
			flatFolders: ['notes'],
			folderOrder: ['notes', 'other'],
			folderOrderEnd: ['notes/sub'],
			folderIcons: { notes: 'star', 'notes/sub': 'book', other: 'pin' },
			excludedTags: ['notes/private'],
		};
		const next = applySettingsChange(current, renameTagSettings(current, 'notes', 'Development'));
		expect(next).toEqual({
			...current,
			hiddenFolders: ['development/secret'],
			filterOnlyFolders: ['development'],
			topLevelFolders: ['development/sub'],
			exclusiveFolders: ['development'],
			flatFolders: ['development'],
			folderOrder: ['development', 'other'],
			folderOrderEnd: ['development/sub'],
			folderIcons: { development: 'star', 'development/sub': 'book', other: 'pin' },
			excludedTags: ['development/private'],
		});
	});

	it('leaves settings for other tags alone', () => {
		const current = { ...DEFAULT_SETTINGS, flatFolders: ['notebook'] };
		expect(applySettingsChange(current, renameTagSettings(current, 'notes', 'dev'))).toEqual(current);
	});
});

describe('deleteTagSettings', () => {
	it('drops settings for the tag and the tags below it', () => {
		const current = {
			...DEFAULT_SETTINGS,
			hiddenFolders: ['notes/secret', 'other'],
			topLevelFolders: ['notes/sub'],
			flatFolders: ['notes', 'notebook'],
			folderOrder: ['notes', 'other'],
			folderIcons: { notes: 'star', other: 'pin' },
		};
		expect(applySettingsChange(current, deleteTagSettings(current, ['Notes']))).toEqual({
			...current,
			hiddenFolders: ['other'],
			topLevelFolders: [],
			flatFolders: ['notebook'],
			folderOrder: ['other'],
			folderIcons: { other: 'pin' },
		});
	});

	it('drops settings for several tags at once', () => {
		const current = { ...DEFAULT_SETTINGS, hiddenFolders: ['a', 'b/x', 'c'] };
		expect(applySettingsChange(current, deleteTagSettings(current, ['a', 'b'])).hiddenFolders).toEqual(['c']);
	});
});

describe('tagFormat', () => {
	it('writes tags as an inline frontmatter list unless told otherwise', () => {
		expect(DEFAULT_SETTINGS.tagFormat).toBe('frontmatter-inline');
		expect(migrateSettings({ version: SETTINGS_VERSION }).tagFormat).toBe('frontmatter-inline');
	});

	it('keeps a known format and drops an unknown one', () => {
		expect(migrateSettings({ version: SETTINGS_VERSION, tagFormat: 'body-list' }).tagFormat).toBe('body-list');
		expect(migrateSettings({ version: SETTINGS_VERSION, tagFormat: 'sideways' }).tagFormat).toBe('frontmatter-inline');
	});
});

describe('settingsUndo and revertSettings', () => {
	it('records only the settings that changed', () => {
		const after = { ...DEFAULT_SETTINGS, hiddenFolders: ['foo'] };
		expect(settingsUndo(DEFAULT_SETTINGS, after)).toEqual({ before: { hiddenFolders: [] }, after: { hiddenFolders: ['foo'] } });
		expect(settingsUndo(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS })).toBeUndefined();
	});

	it('puts back the old values of settings that still hold the new ones', () => {
		const after = { ...DEFAULT_SETTINGS, hiddenFolders: ['foo'], compactFolders: false };
		const undo = settingsUndo(DEFAULT_SETTINGS, after);
		expect(undo).toBeDefined();
		if (!undo) return;
		expect(revertSettings(after, undo)).toEqual({ hiddenFolders: [], compactFolders: true });
	});

	it('leaves a setting alone that changed again since, so the newer change stays', () => {
		const after = { ...DEFAULT_SETTINGS, hiddenFolders: ['foo'], compactFolders: false };
		const undo = settingsUndo(DEFAULT_SETTINGS, after);
		if (!undo) throw new Error('expected a change');
		const later = { ...after, hiddenFolders: ['foo', 'bar'] };
		expect(revertSettings(later, undo)).toEqual({ compactFolders: true });
	});

	it('puts the new values back to redo, leaving settings that changed since the undo', () => {
		const after = { ...DEFAULT_SETTINGS, hiddenFolders: ['foo'], compactFolders: false };
		const undo = settingsUndo(DEFAULT_SETTINGS, after);
		if (!undo) throw new Error('expected a change');
		expect(reapplySettings(DEFAULT_SETTINGS, undo)).toEqual({ hiddenFolders: ['foo'], compactFolders: false });
		expect(reapplySettings({ ...DEFAULT_SETTINGS, compactFolders: false }, undo)).toEqual({ hiddenFolders: ['foo'] });
	});
});
