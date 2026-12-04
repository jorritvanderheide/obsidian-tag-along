import { describe, expect, it } from 'vitest';
import {
	applyToBody,
	copiedTag,
	movedTag,
	planAddCopies,
	applyToList,
	isEmptyChange,
	planCopy,
	planDelete,
	planMove,
	planRemove,
	planRename,
	readTagList,
	newFolderTag,
	renamedTag,
	renameFolderKey,
	sourcePrefixes,
	swapPrefix,
	type TagChange,
} from '../src/core/retag';
import { TagMap } from '../src/core/tag-map';
import type { NoteEntry } from '../src/core/tags';

function replacements(change: TagChange): Record<string, string> {
	return Object.fromEntries(change.replace);
}

describe('swapPrefix', () => {
	it('swaps a whole tag', () => {
		expect(swapPrefix('notes', 'notes', 'development')).toBe('development');
	});

	it('keeps the levels below the prefix, as they are spelled', () => {
		expect(swapPrefix('Notes/Sub/Deep', 'notes', 'development')).toBe('development/Sub/Deep');
	});

	it('ignores case and a leading #', () => {
		expect(swapPrefix('#NOTES/a', 'Notes', 'Dev')).toBe('Dev/a');
	});

	it('leaves tags that only share the start of a name alone', () => {
		expect(swapPrefix('notebook', 'note', 'x')).toBeUndefined();
		expect(swapPrefix('other/notes', 'notes', 'x')).toBeUndefined();
	});
});

describe('planMove', () => {
	it('swaps the tag of the source folder for the target', () => {
		const change = planMove(['notes', 'status/active'], ['notes'], 'Development');
		expect(replacements(change)).toEqual({ notes: 'Development' });
		expect(change.add).toEqual([]);
	});

	it('keeps sub-levels below the source folder', () => {
		expect(replacements(planMove(['notes/a/b'], ['notes'], 'development'))).toEqual({
			'notes/a/b': 'development/a/b',
		});
	});

	it('also moves a parent tag that nothing else needs, so the note leaves the source tree', () => {
		const change = planMove(['notes', 'notes/x'], ['notes/x'], 'development');
		expect(replacements(change)).toEqual({
			'notes/x': 'development',
			notes: 'development',
		});
	});

	it('keeps a parent tag that another of the note tags still sits under', () => {
		const change = planMove(['notes', 'notes/x', 'notes/y'], ['notes/x'], 'development');
		expect(replacements(change)).toEqual({ 'notes/x': 'development' });
	});

	it('keeps a parent tag that the target sits under', () => {
		expect(replacements(planMove(['notes', 'notes/x'], ['notes/x'], 'notes/y'))).toEqual({ 'notes/x': 'notes/y' });
		expect(replacements(planMove(['notes', 'notes/x'], ['notes/x'], 'notes'))).toEqual({ 'notes/x': 'notes' });
	});

	it('moves parents deepest first', () => {
		const change = planMove(['a', 'a/b', 'a/b/c'], ['a/b/c'], 'z');
		expect(replacements(change)).toEqual({
			'a/b/c': 'z',
			'a/b': 'z',
			a: 'z',
		});
	});

	it('adds the target when the note has no tag in the source folder, like an untagged note', () => {
		const change = planMove(['other'], [], 'development');
		expect(change.replace.size).toBe(0);
		expect(change.add).toEqual(['development']);
	});

	it('does nothing when source and target are the same tag', () => {
		expect(isEmptyChange(planMove(['notes'], ['Notes'], 'notes'))).toBe(true);
	});

	it('takes tags written with a #', () => {
		expect(replacements(planMove(['#Notes'], ['notes'], 'dev'))).toEqual({
			notes: 'dev',
		});
	});
});

describe('planCopy', () => {
	it('adds the target tag', () => {
		expect(planCopy(['notes'], 'development')).toEqual({
			replace: new Map(),
			add: ['development'],
			remove: new Set(),
		});
	});

	it('adds nothing when the note already has the tag or one below it', () => {
		expect(isEmptyChange(planCopy(['Development'], 'development'))).toBe(true);
		expect(isEmptyChange(planCopy(['development/x'], 'development'))).toBe(true);
	});
});

describe('planRename', () => {
	it('renames the tag and every tag below it', () => {
		const change = planRename(
			['domain/coding', 'domain/Coding/web', 'domain', 'other'],
			'domain/coding',
			'domain/programming',
		);
		expect(replacements(change)).toEqual({
			'domain/coding': 'domain/programming',
			'domain/coding/web': 'domain/programming/web',
		});
		expect(change.add).toEqual([]);
	});

	it('respells a tag when only its case changes', () => {
		expect(replacements(planRename(['coding'], 'coding', 'Coding'))).toEqual({ coding: 'Coding' });
	});
});

describe('planDelete', () => {
	it('swaps the tag, and every tag below it, for deleted-tag', () => {
		const change = planDelete(['Notes', 'notes/Sub', 'notebook', 'other'], ['notes']);
		expect(replacements(change)).toEqual({ notes: 'deleted-tag', 'notes/sub': 'deleted-tag' });
		expect(change.remove.size).toBe(0);
		expect(change.add).toEqual([]);
	});

	it('deletes several tags at once', () => {
		expect(replacements(planDelete(['a', 'b/x', 'c'], ['a', 'b']))).toEqual({ a: 'deleted-tag', 'b/x': 'deleted-tag' });
	});

	it('removes deleted-tag itself for real', () => {
		const change = planDelete(['deleted-tag', 'Deleted-tag/x', 'other'], ['deleted-tag']);
		expect([...change.remove]).toEqual(['deleted-tag', 'deleted-tag/x']);
		expect(change.replace.size).toBe(0);
	});

	it('does nothing to a note without the tag', () => {
		expect(isEmptyChange(planDelete(['other'], ['notes']))).toBe(true);
	});
});

describe('planRemove', () => {
	it('removes the tags that put the note in the folder, with the tags below them', () => {
		const change = planRemove(['Notes', 'notes/a/b', 'other'], ['notes']);
		expect([...change.remove]).toEqual(['notes', 'notes/a/b']);
		expect(change.replace.size).toBe(0);
	});

	it('also removes a parent tag that nothing else needs, so the note leaves the parent folder', () => {
		expect([...planRemove(['notes', 'notes/x'], ['notes/x']).remove]).toEqual(['notes/x', 'notes']);
	});

	it('keeps a parent tag that another tag of the note still sits under', () => {
		expect([...planRemove(['notes', 'notes/x', 'notes/y'], ['notes/x']).remove]).toEqual(['notes/x']);
	});

	it('does nothing to a note with no tag in the folder', () => {
		expect(isEmptyChange(planRemove(['other'], []))).toBe(true);
		expect(isEmptyChange(planRemove(['other'], ['notes']))).toBe(true);
	});
});

describe('readTagList', () => {
	it('reads a list', () => {
		expect(readTagList(['notes', '#dev', ' x '])).toEqual(['notes', 'dev', 'x']);
	});

	it('reads a string split by commas or spaces', () => {
		expect(readTagList('notes, #dev x')).toEqual(['notes', 'dev', 'x']);
	});

	it('reads nothing from anything else', () => {
		expect(readTagList(undefined)).toEqual([]);
		expect(readTagList(null)).toEqual([]);
		expect(readTagList(3)).toEqual([]);
		expect(readTagList(['a', 3, null])).toEqual(['a']);
	});
});

describe('applyToList', () => {
	it('swaps, adds and drops duplicates, keeping the first', () => {
		const change: TagChange = {
			replace: new Map([['notes', 'development']]),
			add: ['status/active'],
			remove: new Set(),
		};
		expect(applyToList(['Notes', 'development', 'x'], change)).toEqual(['development', 'x', 'status/active']);
	});

	it('drops removed tags', () => {
		const change: TagChange = {
			replace: new Map(),
			add: [],
			remove: new Set(['notes', 'notes/sub']),
		};
		expect(applyToList(['#Notes', 'x', 'notes/Sub'], change)).toEqual(['x']);
	});

	it('returns undefined when nothing in the list changes', () => {
		const change: TagChange = {
			replace: new Map([['other', 'y']]),
			add: [],
			remove: new Set(),
		};
		expect(applyToList(['notes'], change)).toBeUndefined();
	});
});

describe('applyToBody', () => {
	const content = 'See #notes and #Notes/sub, not #other.';
	const inline = [
		{ tag: '#notes', start: 4, end: 10 },
		{ tag: '#Notes/sub', start: 15, end: 25 },
		{ tag: '#other', start: 31, end: 37 },
	];

	it('rewrites the inline tags that change, from the end so offsets stay right', () => {
		const change = planRename(['notes', 'Notes/sub', 'other'], 'notes', 'development');
		expect(applyToBody(content, inline, change)).toBe('See #development and #development/sub, not #other.');
	});

	it('deletes removed inline tags, with the space before them', () => {
		const change = planRemove(['notes', 'Notes/sub', 'other'], ['notes']);
		expect(applyToBody(content, inline, change)).toBe('See and, not #other.');
	});

	it('writes deleted-tag in place of a deleted inline tag', () => {
		const change = planDelete(['notes', 'Notes/sub', 'other'], ['notes']);
		expect(applyToBody(content, inline, change)).toBe('See #deleted-tag and #deleted-tag, not #other.');
	});

	describe('deleting a tag', () => {
		const remove: TagChange = {
			replace: new Map(),
			add: [],
			remove: new Set(['notes', 'notes/x']),
		};
		function deleteIn(text: string): string {
			const inline = [...text.matchAll(/#notes(\/x)?/g)].map((m) => ({
				tag: m[0],
				start: m.index,
				end: m.index + m[0].length,
			}));
			return applyToBody(text, inline, remove);
		}

		it('takes the space after a tag at the start of a line', () => {
			expect(deleteIn('#notes draft\nnext')).toBe('draft\nnext');
		});

		it('takes the space before a tag at the end of a line or the note', () => {
			expect(deleteIn('draft #notes\nnext')).toBe('draft\nnext');
			expect(deleteIn('draft #notes')).toBe('draft');
		});

		it('takes the space before a tag followed by punctuation', () => {
			expect(deleteIn('a draft #notes.')).toBe('a draft.');
		});

		it('takes out a line that held only tags it deletes', () => {
			expect(deleteIn('a\n#notes\nb')).toBe('a\nb');
			expect(deleteIn('a\n#notes #notes/x\nb')).toBe('a\nb');
			expect(deleteIn('a\n#notes')).toBe('a');
			expect(deleteIn('#notes\nb')).toBe('b');
		});

		it('keeps a line that still has other text', () => {
			expect(deleteIn('a\n#notes #keep\nb')).toBe('a\n#keep\nb');
		});

		it('keeps a Windows line ending', () => {
			expect(deleteIn('a\r\n#notes\r\nb')).toBe('a\r\nb');
		});
	});

	it('leaves a tag alone when the text at its offsets changed in the meantime', () => {
		const change = planRename(['notes'], 'notes', 'dev');
		expect(applyToBody('xxxx#nope', [{ tag: '#notes', start: 4, end: 10 }], change)).toBe('xxxx#nope');
	});
});

describe('sourcePrefixes', () => {
	function shownTag(notes: NoteEntry[], topLevelFolders: string[] = []) {
		const map = new TagMap(notes, {
			hiddenFolders: [],
			topLevelFolders,
			exclusiveFolders: [],
		});
		return (tag: string) => map.shownTag(tag);
	}

	it('gives the tag of a plain folder', () => {
		expect(sourcePrefixes(['Notes', 'other'], 'notes', shownTag([]))).toEqual(['Notes']);
	});

	it('gives the folder level of a deeper tag, as a flat folder lists it', () => {
		expect(sourcePrefixes(['notes/a/b'], 'notes', shownTag([]))).toEqual(['notes']);
	});

	it('maps a folder moved to the top level back to where it came from', () => {
		expect(sourcePrefixes(['foo/bar/x'], 'bar', shownTag([], ['foo/bar']))).toEqual(['foo/bar']);
	});

	it('finds every tag of a note in a folder that merges a moved tag with a plain one', () => {
		expect(sourcePrefixes(['foo/bar', 'bar/y'], 'bar', shownTag([], ['foo/bar']))).toEqual(['foo/bar', 'bar']);
	});

	it('gives nothing when the note has no tag in the folder', () => {
		expect(sourcePrefixes(['other'], 'notes', shownTag([]))).toEqual([]);
	});
});

describe('newFolderTag', () => {
	it('names a new folder untitled, below its parent', () => {
		expect(newFolderTag(undefined, () => false)).toBe('untitled');
		expect(newFolderTag('Notes', () => false)).toBe('Notes/untitled');
	});

	it('numbers it when the name is taken, ignoring case', () => {
		const taken = new Set(['notes/untitled', 'notes/untitled-2']);
		expect(newFolderTag('Notes', (tag) => taken.has(tag.toLowerCase()))).toBe('Notes/untitled-3');
	});
});

describe('renamedTag', () => {
	it('renames the last level', () => {
		expect(renamedTag('domain/coding', 1, 'programming')).toBe('domain/programming');
	});

	it('renames a compacted folder as a whole', () => {
		expect(renamedTag('domain/project/website', 2, 'proj/site')).toBe('domain/proj/site');
	});

	it('cleans up the new name', () => {
		expect(renamedTag('notes', 1, ' #Dev/ ')).toBe('Dev');
	});

	it('refuses names that are not tags', () => {
		expect(renamedTag('notes', 1, '')).toBeUndefined();
		expect(renamedTag('notes', 1, 'two words')).toBeUndefined();
		expect(renamedTag('notes', 1, 'a//b')).toBeUndefined();
		expect(renamedTag('notes', 1, 'what?')).toBeUndefined();
		expect(renamedTag('notes', 1, '1984')).toBeUndefined();
	});
});

describe('renameFolderKey', () => {
	it('renames the levels of an open folder key', () => {
		expect(
			renameFolderKey('\ndomain\ndomain/coding\ndomain/coding/web', 'domain/coding', 'domain/programming'),
		).toBe('\ndomain\ndomain/programming\ndomain/programming/web');
	});

	it('renames levels inside filter folders, and the filter folders themselves', () => {
		expect(renameFolderKey('\nnotes\n~source\nsource/book', 'source/book', 'source/novel')).toBe(
			'\nnotes\n~source\nsource/novel',
		);
		expect(renameFolderKey('\nnotes\n~source', 'notes', 'dev')).toBe('\ndev\n~source');
		expect(renameFolderKey('\nnotes\n~source\nsource/book', 'source', 'src')).toBe('\nnotes\n~src\nsrc/book');
	});

	it('lower-cases the new name, as keys are', () => {
		expect(renameFolderKey('\nnotes', 'notes', 'Dev')).toBe('\ndev');
	});
});

describe('copiedTag', () => {
	it('adds -1 to the last level', () => {
		expect(copiedTag('work/projects', () => false)).toBe('work/projects-1');
	});

	it('counts up past names in use', () => {
		const taken = new Set(['work-1', 'work-2']);
		expect(copiedTag('work', (tag) => taken.has(tag))).toBe('work-3');
	});

	it('drops a leading #', () => {
		expect(copiedTag('#work', () => false)).toBe('work-1');
	});
});

describe('movedTag', () => {
	it('puts the folder inside the target, keeping its name', () => {
		expect(movedTag('work/projects', 'archive')).toBe('archive/projects');
	});

	it('moves the folder to the top of the tree without a target', () => {
		expect(movedTag('work/projects', undefined)).toBe('projects');
	});

	it('refuses to move a folder into itself or a folder inside it', () => {
		expect(movedTag('work', 'work')).toBeUndefined();
		expect(movedTag('work', 'Work/projects')).toBeUndefined();
	});

	it('is undefined when the folder already sits there', () => {
		expect(movedTag('work/projects', 'work')).toBeUndefined();
		expect(movedTag('work', undefined)).toBeUndefined();
	});

	it('allows a target whose name only starts like the folder', () => {
		expect(movedTag('work', 'workshop')).toBe('workshop/work');
	});
});

describe('planAddCopies', () => {
	it('adds the copy of every tag at or below the folder, keeping the tags', () => {
		const change = planAddCopies(['work', 'work/Alpha', 'home'], 'work', 'work-1');
		expect(change.add).toEqual(['work-1', 'work-1/Alpha']);
		expect(change.replace.size).toBe(0);
		expect(change.remove.size).toBe(0);
	});

	it('adds each copy once', () => {
		expect(planAddCopies(['#work/a', 'work/a'], 'work', 'work-1').add).toEqual(['work-1/a']);
	});

	it('changes nothing for a note without the tag', () => {
		expect(isEmptyChange(planAddCopies(['home'], 'work', 'work-1'))).toBe(true);
	});
});
