import { describe, expect, it } from 'vitest';
import { addOnce, TagMap, type TagMapOptions } from '../src/core/tag-map';
import type { NoteEntry } from '../src/core/tags';

function note(name: string, ...tags: string[]): NoteEntry {
	return { path: `${name}.md`, name, mtime: 0, ctime: 0, tags };
}

function map(notes: NoteEntry[], options: Partial<TagMapOptions> = {}): TagMap {
	return new TagMap(notes, { hiddenFolders: [], topLevelFolders: [], exclusiveFolders: [], ...options });
}

describe('TagMap', () => {
	describe('tagsOf', () => {
		it('keeps tags as written when nothing is moved or hidden', () => {
			const a = note('A', 'Foo/Bar', 'foo/bar', 'qux');
			expect(map([a]).tagsOf(a)).toEqual(['Foo/Bar', 'qux']);
		});

		it('rewrites tags below a sub-tag moved to the top level, keeping their spelling', () => {
			const a = note('A', 'Foo/Bar/x', 'foo/qux');
			expect(map([a], { topLevelFolders: ['foo/bar'] }).tagsOf(a)).toEqual(['Bar/x', 'foo/qux']);
		});

		it('drops hidden tags and their sub-tags', () => {
			const a = note('A', 'foo/bar', 'foo/bar/x', 'foo/barn');
			expect(map([a], { hiddenFolders: ['foo/bar'] }).tagsOf(a)).toEqual(['foo/barn']);
		});

		it('keeps a moved sub-tag when its parent is hidden, but not when it is hidden itself', () => {
			const a = note('A', 'foo/bar/x');
			expect(map([a], { topLevelFolders: ['foo/bar'], hiddenFolders: ['foo'] }).tagsOf(a)).toEqual(['bar/x']);
			expect(map([a], { topLevelFolders: ['foo/bar'], hiddenFolders: ['foo/bar'] }).tagsOf(a)).toEqual([]);
			expect(map([a], { topLevelFolders: ['foo/bar'], hiddenFolders: ['bar'] }).tagsOf(a)).toEqual([]);
		});

		it('keeps only the tags of exclusive folders, with their sub-tags, on notes that have them', () => {
			const a = note('A', 'Inbox', 'source/book', 'inbox/later', 'archive');
			const b = note('B', 'source/book', 'inboxes');
			const m = map([a, b], { exclusiveFolders: ['inbox', 'archive'] });
			expect(m.tagsOf(a)).toEqual(['Inbox', 'inbox/later', 'archive']);
			expect(m.tagsOf(b)).toEqual(['source/book', 'inboxes']);
		});

		it('finds exclusive folders where they are shown', () => {
			const a = note('A', 'foo/bar/x', 'qux');
			expect(map([a], { topLevelFolders: ['foo/bar'], exclusiveFolders: ['foo/bar'] }).tagsOf(a)).toEqual(['bar/x']);
			// A hidden exclusive folder has nowhere to keep its notes, so they stay under their other tags.
			const b = note('B', 'inbox', 'qux');
			expect(map([b], { hiddenFolders: ['inbox'], exclusiveFolders: ['inbox'] }).tagsOf(b)).toEqual(['qux']);
		});
	});

	describe('shownTags', () => {
		it('gives the folder each tag is shown in, as the tree knows it', () => {
			const m = map([note('A', 'Foo/Bar/x'), note('B', 'qux')], { topLevelFolders: ['foo/bar'] });
			expect(m.shownTags(['#Foo/Bar/x', 'qux'])).toEqual(['bar/x', 'qux']);
		});

		it('drops tags without a folder', () => {
			const m = map([note('A', 'foo/bar')], { hiddenFolders: ['foo'] });
			expect(m.shownTags(['foo/bar', 'qux'])).toEqual(['qux']);
		});

		it('keeps tags that end up in the same folder once, the first one', () => {
			const m = map([note('A', 'foo/bar'), note('B', 'bar')], { topLevelFolders: ['foo/bar'] });
			expect(m.shownTags(['foo/bar', 'bar'])).toEqual(['bar']);
		});
	});

	describe('mapping folders back', () => {
		it('maps folders back to the tags they came from', () => {
			const m = map([note('A', 'foo/bar/x')], { topLevelFolders: ['foo/bar'] });
			expect(m.originalTag('bar/x')).toBe('foo/bar/x');
			expect(m.originalTag('qux/x')).toBe('qux/x');
			expect(m.movedFrom('bar')).toEqual(['foo/bar']);
			expect(m.movedFrom('qux')).toEqual([]);
		});

		it('maps back when the namespace of the same name is hidden', () => {
			const m = map([note('A', 'foo/bar/x'), note('B', 'bar/y')], {
				topLevelFolders: ['foo/bar'],
				hiddenFolders: ['bar/y'],
			});
			expect(m.originalTag('bar/x')).toBe('foo/bar/x');
		});

		it('cannot map back when a moved tag merged with a namespace', () => {
			const m = map([note('A', 'foo/bar/x'), note('B', 'bar/y')], { topLevelFolders: ['foo/bar'] });
			expect(m.originalTag('bar/x')).toBeNull();
		});

		it('lists the sub-tags moved into a top-level folder, deepest first', () => {
			const m = map([note('A', 'foo/bar/baz'), note('B', 'qux')], { topLevelFolders: ['foo/bar', 'foo/bar/baz'] });
			expect(m.movedFrom('baz')).toEqual(['foo/bar/baz']);
			expect(m.movedFrom('qux')).toEqual([]);
		});

		it('knows which top-level folders sub-tags were moved into', () => {
			const m = map([note('A', 'foo/bar/x')], { topLevelFolders: ['foo/bar'] });
			expect(m.isMoved('bar')).toBe(true);
			expect(m.isMoved('foo')).toBe(false);
		});
	});

	describe('entriesFor', () => {
		it('gives the setting entries that end up at the shown tags, as they are stored', () => {
			const m = map([note('A', 'foo/bar'), note('B', 'bar')], { topLevelFolders: ['foo/bar'], hiddenFolders: ['corge'] });
			expect(m.entriesFor(['foo/bar', 'bar', 'qux', 'corge'], ['bar'])).toEqual(['foo/bar', 'bar']);
			expect(m.entriesFor(['foo/bar', 'qux/x'], ['qux', 'qux/x'])).toEqual(['qux/x']);
			expect(m.entriesFor(['corge'], [])).toEqual([]);
		});
	});

	describe('choices for the settings', () => {
		const m = map([note('A', 'foo/bar/x'), note('B', 'qux')], { topLevelFolders: ['foo/bar'] });

		it('offers top-level tags as filter-only, apart from folders sub-tags were moved into', () => {
			expect(m.filterOnlyChoices(['bar', 'foo', 'foo/bar', 'qux'])).toEqual(['foo', 'qux']);
		});

		it('offers every tag for hiding, and moved folders by the name they get', () => {
			expect(m.hiddenChoices(['qux', 'foo', 'foo/bar'])).toEqual(['bar', 'foo', 'foo/bar', 'qux']);
			expect(m.hiddenChoices(['bar', 'foo'])).toEqual(['bar', 'foo']);
		});
	});
});

describe('addOnce', () => {
	it('adds a value to the list under its key, unless it was the last one added', () => {
		const lists = new Map<string, string[]>();
		for (const [key, value] of [['a', 'x'], ['a', 'x'], ['a', 'y'], ['b', 'x'], ['a', 'x']] as const) addOnce(lists, key, value);
		expect(Object.fromEntries(lists)).toEqual({ a: ['x', 'y', 'x'], b: ['x'] });
	});

	describe('folder groups', () => {
		const groups = [{ name: 'Filed', tags: ['source', 'type'] }];
		const a = note('A', 'source/own', 'type/record', 'domain/phd');

		it('shows the tags of a group\'s folders inside the group, under the name as typed', () => {
			expect(map([a], { folderGroups: groups }).tagsOf(a)).toEqual(['Filed/source/own', 'Filed/type/record', 'domain/phd']);
			expect(map([a], { folderGroups: groups }).lowerTagsOf(a)).toEqual(['filed/source/own', 'filed/type/record', 'domain/phd']);
		});

		it('maps a folder in a group back to the tag it comes from, and the group to none', () => {
			const m = map([a], { folderGroups: groups });
			expect(m.originalTag('filed/source/own')).toBe('source/own');
			expect(m.originalTag('filed/source')).toBe('source');
			expect(m.originalTag('filed')).toBeNull();
			expect(m.shownTag('source/own')).toBe('filed/source/own');
			expect(m.shownTag('filed')).toBe('filed');
		});

		// Folder settings store tags as written, so a folder keeps them in a group.
		it('translates folder settings to where the folders are shown', () => {
			expect(map([a], { folderGroups: groups }).shownTags(['source', 'filed', 'domain'])).toEqual(['filed/source', 'filed', 'domain']);
		});

		it('puts a sub-tag moved to the top level in a group by the name it is shown with', () => {
			const b = note('B', 'project/reading/x');
			const m = map([b], { topLevelFolders: ['project/reading'], folderGroups: [{ name: 'Filed', tags: ['project/reading'] }] });
			expect(m.tagsOf(b)).toEqual(['Filed/reading/x']);
			expect(m.originalTag('filed/reading/x')).toBe('project/reading/x');
		});

		it('hides a group, or one of its folders, like any folder', () => {
			expect(map([a], { folderGroups: groups, hiddenFolders: ['filed'] }).tagsOf(a)).toEqual(['domain/phd']);
			expect(map([a], { folderGroups: groups, hiddenFolders: ['source'] }).tagsOf(a)).toEqual(['Filed/type/record', 'domain/phd']);
		});

		it('keeps notes in an exclusive group, or an exclusive folder in one', () => {
			expect(map([a], { folderGroups: groups, exclusiveFolders: ['filed'] }).tagsOf(a)).toEqual(['Filed/source/own', 'Filed/type/record']);
			expect(map([a], { folderGroups: groups, exclusiveFolders: ['type'] }).tagsOf(a)).toEqual(['Filed/type/record']);
		});

		it('leaves a filter-only tag out of a group, since it has no folder to put there', () => {
			expect(map([a], { folderGroups: groups, filterOnlyFolders: ['type'] }).tagsOf(a)).toEqual(['Filed/source/own', 'type/record', 'domain/phd']);
		});

		// A tag of the group's own name merges with the group, so the merged folders stand for no single tag.
		it('merges with a tag of the group\'s name', () => {
			const b = note('B', 'filed/old');
			const m = map([a, b], { folderGroups: groups });
			expect(m.tagsOf(b)).toEqual(['filed/old']);
			expect(m.originalTag('filed/source/own')).toBeNull();
		});

		it('ignores a group without a usable name or members, and puts a folder in its first group only', () => {
			const m = map([a], {
				folderGroups: [
					{ name: '', tags: ['domain'] },
					{ name: 'Filed', tags: ['source'] },
					{ name: 'Other', tags: ['source', 'type'] },
					{ name: 'Empty', tags: [] },
				],
			});
			expect(m.tagsOf(a)).toEqual(['Filed/source/own', 'Other/type/record', 'domain/phd']);
			expect(m.isGroup('empty')).toBe(false);
		});

		it('filters a group\'s tags by the group and the member', () => {
			const m = map([a], { folderGroups: groups });
			expect(m.filterKeyOf('filed/type/record')).toBe('filed/type');
			expect(m.filterKeyOf('filed/type')).toBe('filed/type');
			expect(m.filterKeyOf('domain/phd')).toBe('domain');
			expect(m.isGroupMember('filed/type')).toBe(true);
			expect(m.isGroupMember('filed/type/record')).toBe(false);
		});

		it('offers a group for hiding, and not its folders as filter-only', () => {
			const m = map([a], { folderGroups: groups });
			expect(m.hiddenChoices(['domain', 'source', 'type'])).toContain('filed');
			expect(m.filterOnlyChoices(['domain', 'source', 'type'])).toEqual(['domain']);
		});
	});

});
