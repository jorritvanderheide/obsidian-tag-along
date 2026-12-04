import { describe, expect, it } from 'vitest';
import { reappliedText, restoredText, sameBytes, UndoHistory } from '../src/core/history';

describe('UndoHistory', () => {
	it('undoes the latest step first', () => {
		const history = new UndoHistory<string>(10);
		history.push('a');
		history.push('b');
		expect(history.undo()).toBe('b');
		expect(history.undo()).toBe('a');
		expect(history.undo()).toBeUndefined();
	});

	it('redoes undone steps, latest undone first', () => {
		const history = new UndoHistory<string>(10);
		history.push('a');
		history.push('b');
		history.undo();
		history.undo();
		expect(history.redo()).toBe('a');
		expect(history.redo()).toBe('b');
		expect(history.redo()).toBeUndefined();
	});

	it('can undo a redone step again', () => {
		const history = new UndoHistory<string>(10);
		history.push('a');
		history.undo();
		history.redo();
		expect(history.undo()).toBe('a');
	});

	it('forgets what can be redone once a new change is made', () => {
		const history = new UndoHistory<string>(10);
		history.push('a');
		history.undo();
		history.push('b');
		expect(history.redo()).toBeUndefined();
		expect(history.undo()).toBe('b');
	});

	it('forgets the oldest step past its limit', () => {
		const history = new UndoHistory<string>(2);
		history.push('a');
		history.push('b');
		history.push('c');
		expect(history.undo()).toBe('c');
		expect(history.undo()).toBe('b');
		expect(history.undo()).toBeUndefined();
	});

	it('keeps to its limit when redone steps go back on the undo side', () => {
		const history = new UndoHistory<string>(2);
		history.push('a');
		history.push('b');
		history.undo();
		history.push('c');
		history.push('d');
		expect(history.undo()).toBe('d');
		expect(history.undo()).toBe('c');
		expect(history.undo()).toBeUndefined();
	});

	it('refuses a limit below one', () => {
		expect(() => new UndoHistory<string>(0)).toThrow();
	});
});

describe('restoredText', () => {
	it('gives the text from before the edit when the note still reads as the edit left it', () => {
		expect(restoredText('after', { before: 'before', after: 'after' })).toBe('before');
	});

	it('gives nothing when the note changed since, so a newer edit is not lost', () => {
		expect(restoredText('typed more', { before: 'before', after: 'after' })).toBeUndefined();
	});
});

describe('reappliedText', () => {
	it('gives the text after the edit when the note still reads as before it', () => {
		expect(reappliedText('before', { before: 'before', after: 'after' })).toBe('after');
	});

	it('gives nothing when the note changed since the undo', () => {
		expect(reappliedText('typed more', { before: 'before', after: 'after' })).toBeUndefined();
	});
});

describe('sameBytes', () => {
	const bytes = (...values: number[]) => new Uint8Array(values).buffer;

	it('compares contents, not identity', () => {
		expect(sameBytes(bytes(1, 2, 3), bytes(1, 2, 3))).toBe(true);
		expect(sameBytes(bytes(1, 2, 3), bytes(1, 2, 4))).toBe(false);
		expect(sameBytes(bytes(1, 2), bytes(1, 2, 3))).toBe(false);
	});
});
