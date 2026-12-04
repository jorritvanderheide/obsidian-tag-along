import { describe, expect, it } from 'vitest';
import type { InlineTag, TagChange } from '../src/core/retag';
import { applyChange, readFrontmatterTags, TAG_FORMATS } from '../src/core/tag-format';

function change(parts: Partial<TagChange>): TagChange {
	return { replace: new Map(), add: [], remove: new Set(), ...parts };
}

/** The inline tags of a note, found the way Obsidian's cache does: every `#tag` outside the frontmatter. */
function inlineTags(content: string): InlineTag[] {
	const bodyStart = content.startsWith('---\n') ? content.indexOf('\n---', 3) + 4 : 0;
	const tags: InlineTag[] = [];
	for (const match of content.slice(bodyStart).matchAll(/#[^\s#,]+/g)) {
		const start = bodyStart + (match.index ?? 0);
		tags.push({ tag: match[0], start, end: start + match[0].length });
	}
	return tags;
}

function apply(content: string, parts: Partial<TagChange>, format: (typeof TAG_FORMATS)[number]): string {
	return applyChange(content, inlineTags(content), change(parts), format);
}

describe('readFrontmatterTags', () => {
	it('reads an inline list, a block list and a plain string', () => {
		expect(readFrontmatterTags('---\ntags: [a, "b", \'#c\']\n---\n')).toEqual(['a', 'b', 'c']);
		expect(readFrontmatterTags('---\ntags:\n  - a\n  - "#b"\n---\n')).toEqual(['a', 'b']);
		expect(readFrontmatterTags('---\ntags:\n- a\n- b\ntitle: x\n---\n')).toEqual(['a', 'b']);
		expect(readFrontmatterTags('---\ntags: a, b c\n---\n')).toEqual(['a', 'b', 'c']);
	});

	it('reads an inline list split over lines', () => {
		expect(readFrontmatterTags('---\ntags: [a,\n  b]\n---\n')).toEqual(['a', 'b']);
	});

	it('reads nothing without frontmatter or a tags property', () => {
		expect(readFrontmatterTags('# Title\ntags: [a]')).toEqual([]);
		expect(readFrontmatterTags('---\ntitle: x\n---\n')).toEqual([]);
	});
});

describe('applyChange, frontmatter formats', () => {
	it('adds a tag as an inline list by default', () => {
		expect(apply('---\ntitle: x\n---\nText', { add: ['dev'] }, 'frontmatter-inline')).toBe(
			'---\ntitle: x\ntags: [dev]\n---\nText',
		);
	});

	it('adds a tag as a block list', () => {
		expect(apply('---\ntitle: x\n---\nText', { add: ['dev'] }, 'frontmatter-list')).toBe(
			'---\ntitle: x\ntags:\n  - dev\n---\nText',
		);
	});

	it('creates the frontmatter when a note has none', () => {
		expect(apply('Text', { add: ['dev'] }, 'frontmatter-inline')).toBe('---\ntags: [dev]\n---\nText');
		expect(apply('', { add: ['dev'] }, 'frontmatter-list')).toBe('---\ntags:\n  - dev\n---\n');
	});

	it('rewrites an existing tags property in the chosen style, keeping the other properties', () => {
		const note = '---\ntitle: x\ntags:\n  - a\n  - b\ndate: 2026-01-01\n---\nText';
		expect(apply(note, { add: ['c'] }, 'frontmatter-inline')).toBe(
			'---\ntitle: x\ntags: [a, b, c]\ndate: 2026-01-01\n---\nText',
		);
		expect(apply('---\ntags: [a]\n---\n', { add: ['b'] }, 'frontmatter-list')).toBe('---\ntags:\n  - a\n  - b\n---\n');
	});

	it('swaps and removes tags in the property', () => {
		const note = '---\ntags: [notes, keep, old]\n---\n';
		expect(apply(note, { replace: new Map([['notes', 'dev']]), remove: new Set(['old']) }, 'frontmatter-inline')).toBe(
			'---\ntags: [dev, keep]\n---\n',
		);
	});

	it('quotes tags that YAML would read as something other than text', () => {
		expect(apply('---\n---\n', { add: ['true', '1e5', 'ok'] }, 'frontmatter-inline')).toBe(
			'---\ntags: ["true", "1e5", ok]\n---\n',
		);
	});

	it('keeps Windows line endings', () => {
		expect(apply('---\r\ntitle: x\r\n---\r\nText', { add: ['dev'] }, 'frontmatter-inline')).toBe(
			'---\r\ntitle: x\r\ntags: [dev]\r\n---\r\nText',
		);
	});

	it('leaves the note alone when nothing changes', () => {
		const note = '---\ntags:\n- a\n---\n#b text';
		expect(apply(note, {}, 'frontmatter-inline')).toBe(note);
		expect(apply(note, { replace: new Map([['x', 'y']]) }, 'frontmatter-inline')).toBe(note);
	});
});

describe('applyChange, body formats', () => {
	it('starts a tag line right after the frontmatter, with a blank line before the text', () => {
		expect(apply('---\ntitle: x\n---\nText', { add: ['dev'] }, 'body-inline')).toBe('---\ntitle: x\n---\n#dev\n\nText');
		expect(apply('Text', { add: ['dev', 'b'] }, 'body-inline')).toBe('#dev #b\n\nText');
	});

	it('adds to a tag line that is already there', () => {
		expect(apply('---\n---\n#a #b\n\nText', { add: ['c'] }, 'body-inline')).toBe('---\n---\n#a #b #c\n\nText');
	});

	it('starts a bullet list of tags, or adds to one', () => {
		expect(apply('Text', { add: ['dev', 'b'] }, 'body-list')).toBe('- #dev\n- #b\n\nText');
		expect(apply('- #a\n\nText', { add: ['c'] }, 'body-list')).toBe('- #a\n- #c\n\nText');
	});

	it('does not add tags to the frontmatter', () => {
		expect(apply('---\ntags: [a]\n---\nText', { add: ['b'] }, 'body-inline')).toBe('---\ntags: [a]\n---\n#b\n\nText');
	});

	it('swaps tags where they are written, keeping the style of a tags property', () => {
		const note = '---\ntags:\n  - notes\n---\nSee #notes here';
		expect(apply(note, { replace: new Map([['notes', 'dev']]) }, 'body-inline')).toBe(
			'---\ntags:\n  - dev\n---\nSee #dev here',
		);
	});

	it('takes a removed tag out of the tag line, and the line out when it is empty', () => {
		expect(apply('#a #b\n\nText #a', { remove: new Set(['a']) }, 'body-inline')).toBe('#b\n\nText');
		expect(apply('---\n---\n#a\n\nText', { remove: new Set(['a']) }, 'body-inline')).toBe('---\n---\nText');
		expect(apply('- #a\n- #b\n\nText', { remove: new Set(['a', 'b']) }, 'body-list')).toBe('Text');
	});
});

describe('TAG_FORMATS', () => {
	it('starts with the default', () => {
		expect(TAG_FORMATS[0]).toBe('frontmatter-inline');
	});
});
