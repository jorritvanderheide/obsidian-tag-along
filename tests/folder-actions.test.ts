import { describe, expect, it } from 'vitest';
import {
	createsInFolder,
	iconName,
	isMoveItem,
	moveTargets,
	parseTagBookmark,
	tagBookmarkUrl,
	tagSearchQuery,
} from '../src/core/folder-actions';

describe('createsInFolder', () => {
	it('keeps items in the section where Obsidian puts New note, New canvas and New base', () => {
		expect(createsInFolder({ section: 'action-primary', title: 'New canvas' })).toBe(true);
		// Excalidraw puts "Create new drawing" there too.
		expect(createsInFolder({ section: 'action-primary', title: 'Create new drawing' })).toBe(true);
	});

	it('keeps items without a section whose title says they make something new', () => {
		// Templater adds this one without a section.
		expect(createsInFolder({ section: '', title: 'Create new note from template' })).toBe(true);
		expect(createsInFolder({ section: '', title: '  new board' })).toBe(true);
	});

	it('drops items that do something to the folder itself', () => {
		expect(createsInFolder({ section: 'action', title: 'Search in folder' })).toBe(false);
		expect(createsInFolder({ section: 'action', title: 'Bookmark...' })).toBe(false);
		expect(createsInFolder({ section: 'action', title: 'Move folder to...' })).toBe(false);
		expect(createsInFolder({ section: 'system', title: 'Show in system explorer' })).toBe(false);
		expect(createsInFolder({ section: '', title: 'Newsletter export' })).toBe(false);
		expect(createsInFolder({ section: '', title: 'Recreate index' })).toBe(false);
	});
});

describe('iconName', () => {
	it('finds the icon among the classes of the drawn icon', () => {
		expect(iconName(['svg-icon', 'lucide-folder-tree'])).toBe('lucide-folder-tree');
	});

	it('is undefined without an icon', () => {
		expect(iconName([])).toBeUndefined();
		expect(iconName(['svg-icon'])).toBeUndefined();
	});
});

describe('isMoveItem', () => {
	it("finds Obsidian's Move file to... in any language by its section and icon", () => {
		expect(isMoveItem({ section: 'action', title: 'Déplacer le fichier vers...', icon: 'lucide-folder-tree' })).toBe(true);
	});

	it('leaves other items alone', () => {
		expect(isMoveItem({ section: 'action', title: 'Bookmark...', icon: 'lucide-bookmark' })).toBe(false);
		expect(isMoveItem({ section: 'view', title: 'Tree', icon: 'lucide-folder-tree' })).toBe(false);
	});
});

describe('moveTargets', () => {
	it('lists every tag and its parents, sorted, without the folder itself or what is inside it', () => {
		expect(moveTargets(['work/projects/alpha', 'work/admin', 'home', 'Work/Projects'], 'work/projects')).toEqual([
			'home',
			'work',
			'work/admin',
		]);
	});

	it('lists everything when nothing is being moved, such as for notes', () => {
		expect(moveTargets(['b', 'a/c'], undefined)).toEqual(['a', 'a/c', 'b']);
	});

	it('keeps the first spelling of a tag', () => {
		expect(moveTargets(['Work', 'work'], undefined)).toEqual(['Work']);
	});
});

describe('tagSearchQuery', () => {
	it('searches for the tag and the tags below it', () => {
		expect(tagSearchQuery('work/projects')).toBe('tag:#work/projects');
		expect(tagSearchQuery('#work')).toBe('tag:#work');
	});
});

describe('tag bookmarks', () => {
	it('builds a link that opens the tag in Tag Along', () => {
		expect(tagBookmarkUrl('My vault', 'work/projects')).toBe('obsidian://tag-along?vault=My%20vault&tag=work%2Fprojects');
	});

	it('reads the tag back from what Obsidian passes to the handler', () => {
		expect(parseTagBookmark({ action: 'tag-along', vault: 'My vault', tag: 'work/projects' })).toBe('work/projects');
		expect(parseTagBookmark({ action: 'tag-along', tag: '#work' })).toBe('work');
	});

	it('ignores a link without a tag', () => {
		expect(parseTagBookmark({ action: 'tag-along' })).toBeUndefined();
		expect(parseTagBookmark({ action: 'tag-along', tag: '  ' })).toBeUndefined();
	});
});
