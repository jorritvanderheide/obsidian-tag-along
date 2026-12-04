import { describe, expect, it } from 'vitest';
import { NewFileWatch } from '../src/core/new-file-watch';

describe('NewFileWatch', () => {
	it('picks a file that was created and then opened', () => {
		const watch = new NewFileWatch();
		watch.created('Untitled.md');
		expect(watch.opened('Untitled.md')).toBe(true);
	});

	it('ignores a file that was opened but not created while waiting', () => {
		const watch = new NewFileWatch();
		expect(watch.opened('Old note.md')).toBe(false);
	});

	it('ignores a file that was created but never opened, such as a synced note', () => {
		const watch = new NewFileWatch();
		watch.created('Synced.md');
		watch.created('Untitled.md');
		expect(watch.opened('Untitled.md')).toBe(true);
	});

	it('follows a new file that is renamed before it opens, as a template can do', () => {
		const watch = new NewFileWatch();
		watch.created('Untitled.md');
		watch.renamed('Untitled.md', 'Meeting.md');
		expect(watch.opened('Untitled.md')).toBe(false);
		expect(watch.opened('Meeting.md')).toBe(true);
	});

	it('ignores renames of files it is not watching', () => {
		const watch = new NewFileWatch();
		watch.renamed('Other.md', 'Moved.md');
		expect(watch.opened('Moved.md')).toBe(false);
	});

	it('rejects an empty path', () => {
		const watch = new NewFileWatch();
		expect(() => watch.created('')).toThrow();
		expect(() => watch.renamed('', 'a.md')).toThrow();
	});
});
