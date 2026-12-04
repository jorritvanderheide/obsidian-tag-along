import { describe, expect, it } from 'vitest';
import { afterMove, isCutRow, pickedNotes, rangeBetween } from '../src/core/select';

describe('rangeBetween', () => {
	const items = ['a', 'b', 'c', 'd', 'e'];

	it('returns the items from one to the other, in either direction', () => {
		expect(rangeBetween(items, 'b', 'd')).toEqual(['b', 'c', 'd']);
		expect(rangeBetween(items, 'd', 'b')).toEqual(['b', 'c', 'd']);
		expect(rangeBetween(items, 'c', 'c')).toEqual(['c']);
	});

	it('returns only the target when the start is not in the list', () => {
		expect(rangeBetween(items, 'x', 'c')).toEqual(['c']);
		expect(rangeBetween(items, undefined, 'c')).toEqual(['c']);
	});
});

describe('pickedNotes', () => {
	const selected = new Map([
		['a.md', 'notes'],
		['b.md', 'dev'],
	]);

	it('takes every selected note, with the folder each was selected in, when the row is one of them', () => {
		expect(pickedNotes(selected, 'b.md', 'dev')).toEqual([
			['a.md', 'notes'],
			['b.md', 'dev'],
		]);
	});

	it('takes the folder of the row picked up for its own note, as a note can show in several folders', () => {
		expect(pickedNotes(selected, 'a.md', 'other')).toEqual([
			['a.md', 'other'],
			['b.md', 'dev'],
		]);
	});

	it('takes only the row when it is not selected, or the only one selected', () => {
		expect(pickedNotes(selected, 'c.md', 'x')).toEqual([['c.md', 'x']]);
		expect(pickedNotes(new Map([['a.md', 'notes']]), 'a.md', 'notes')).toEqual([['a.md', 'notes']]);
	});
});

describe('afterMove', () => {
	it('puts moved notes that are selected in the folder they went to, and leaves the rest', () => {
		const selected = new Map([
			['a.md', 'notes'],
			['b.md', 'dev'],
			['c.md', 'notes'],
		]);
		afterMove(selected, ['a.md', 'x.md'], 'target');
		expect([...selected]).toEqual([
			['a.md', 'target'],
			['b.md', 'dev'],
			['c.md', 'notes'],
		]);
	});
});

describe('isCutRow', () => {
	const cut = [
		{ path: 'a.md', from: 'notes' },
		{ path: 'b.md', from: '' },
	];

	it('marks a cut note only in the folder it was cut from', () => {
		expect(isCutRow(cut, 'a.md', 'notes')).toBe(true);
		expect(isCutRow(cut, 'a.md', 'dev')).toBe(false);
	});

	it('marks a note cut at the top of the tree only there', () => {
		expect(isCutRow(cut, 'b.md', '')).toBe(true);
		expect(isCutRow(cut, 'b.md', 'notes')).toBe(false);
	});

	it('marks nothing else', () => {
		expect(isCutRow(cut, 'c.md', 'notes')).toBe(false);
		expect(isCutRow([], 'a.md', 'notes')).toBe(false);
	});
});
