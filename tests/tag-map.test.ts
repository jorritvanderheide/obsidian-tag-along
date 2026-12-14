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
});
