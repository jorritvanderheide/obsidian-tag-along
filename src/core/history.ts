/**
 * The steps that can be undone and redone. Undoing a step makes it redoable, and redoing it makes it
 * undoable again; a new step forgets everything redoable. Past `limit` steps on either side, the
 * oldest is forgotten.
 */
export class UndoHistory<T> {
	private readonly done: T[] = [];
	private readonly undone: T[] = [];

	constructor(private readonly limit: number) {
		if (!Number.isInteger(limit) || limit < 1) throw new Error(`An undo history needs a limit of at least 1, not ${limit}`);
	}

	push(step: T): void {
		this.undone.length = 0;
		this.add(this.done, step);
	}

	/** Takes the newest step off the undo side and puts it on the redo side. */
	undo(): T | undefined {
		const step = this.done.pop();
		if (step !== undefined) this.add(this.undone, step);
		return step;
	}

	/** Takes the newest undone step off the redo side and puts it back on the undo side. */
	redo(): T | undefined {
		const step = this.undone.pop();
		if (step !== undefined) this.add(this.done, step);
		return step;
	}

	private add(steps: T[], step: T): void {
		steps.push(step);
		if (steps.length > this.limit) steps.shift();
	}
}

/** The text of a note before and after Tag Along changed it. */
export interface TextEdit {
	before: string;
	after: string;
}

/**
 * The text to put back to undo an edit, or undefined when the note changed after the edit: putting
 * the old text back then would throw away the newer change.
 */
export function restoredText(current: string, edit: TextEdit): string | undefined {
	return current === edit.after ? edit.before : undefined;
}

/** The text to write to redo an undone edit, or undefined when the note changed after the undo. */
export function reappliedText(current: string, edit: TextEdit): string | undefined {
	return current === edit.before ? edit.after : undefined;
}

/** Whether two files hold the same bytes, so a note about to be deleted again is still the one kept. */
export function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
	if (a.byteLength !== b.byteLength) return false;
	const left = new Uint8Array(a);
	const right = new Uint8Array(b);
	return left.every((byte, i) => byte === right[i]);
}
