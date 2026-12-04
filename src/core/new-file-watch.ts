/**
 * Which file another plugin's New... item made: the first one created and then opened while Tag
 * Along waits. Those items open what they make; a note that sync or another plugin creates in the
 * background isn't opened, so it isn't mistaken for it.
 */
export class NewFileWatch {
	private readonly paths = new Set<string>();

	created(path: string): void {
		if (path === '') throw new Error('Tag Along: a created file needs a path');
		this.paths.add(path);
	}

	/** Keeps track of a new file renamed before it opens, as a template can rename the note it fills in. */
	renamed(from: string, to: string): void {
		if (from === '' || to === '') throw new Error('Tag Along: a renamed file needs both paths');
		if (!this.paths.delete(from)) return;
		this.paths.add(to);
	}

	/** Whether the opened file is one created while waiting. */
	opened(path: string): boolean {
		return this.paths.has(path);
	}
}
