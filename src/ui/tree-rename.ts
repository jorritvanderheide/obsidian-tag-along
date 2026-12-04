import { type App, Scope, type TFile } from 'obsidian';
import { renameNote } from '../rename';
import type { UndoStep } from '../undo';

interface Editing {
	rowEl: HTMLElement;
	titleEl: HTMLElement;
	/** What the row showed before, put back when the edit is cancelled. */
	shown: string;
	/** The text the edit started from. */
	text: string;
	save: (text: string, previous: string) => void;
	scope: Scope;
}

/**
 * Renames a note or a tag folder in place, like the core file explorer: the name in its row becomes
 * editable. Enter or clicking elsewhere saves, Escape cancels.
 */
export class TreeRename {
	private editing: Editing | null = null;

	constructor(
		private readonly app: App,
		private readonly onEnd: () => void,
		/** Keeps a finished note rename, so it can be undone. */
		private readonly remember: (step: UndoStep) => void,
	) {}

	/** True while a name is being edited. Redrawing the tree then would throw the edit away. */
	isActive(): boolean {
		return this.editing !== null;
	}

	/** Whether an event happened in the name being edited. */
	contains(target: EventTarget | null): boolean {
		return this.editing?.titleEl.contains(target as Node | null) ?? false;
	}

	/** Renames a note: its title, and its file when it was named after the title. */
	start(rowEl: HTMLElement, file: TFile): void {
		const title = rowEl.querySelector<HTMLElement>('.tree-item-inner')?.getText() ?? '';
		this.edit(
			rowEl,
			title,
			(newTitle, oldTitle) =>
				void renameNote(this.app, file, oldTitle, newTitle).then((step) => this.remember(step)),
		);
	}

	/**
	 * Edits the name of a folder. The row shows the name with a capital; the edit starts from the
	 * tag's own spelling, `label`.
	 */
	startFolder(rowEl: HTMLElement, label: string, save: (label: string) => void): void {
		this.edit(rowEl, label, save);
	}

	private edit(rowEl: HTMLElement, text: string, save: (text: string, previous: string) => void): void {
		this.finish(true);
		const titleEl = rowEl.querySelector<HTMLElement>('.tree-item-inner');
		if (!titleEl) return;
		// Keys go to this scope first, so the tree's own keys (arrows, Delete) do not act on the row.
		const scope = new Scope(this.app.scope);
		scope.register([], 'Enter', (evt) => {
			if (evt.isComposing) return true;
			this.finish(true);
			return false;
		});
		scope.register([], 'Escape', () => {
			this.finish(false);
			return false;
		});
		this.editing = { rowEl, titleEl, shown: titleEl.getText(), text, save, scope };
		titleEl.setText(text);
		rowEl.addClass('is-being-renamed');
		// A draggable row would start a drag where you select part of the name.
		rowEl.setAttribute('draggable', 'false');
		titleEl.setAttribute('contenteditable', 'true');
		titleEl.addEventListener('blur', () => this.finish(true), { once: true });
		this.app.keymap.pushScope(scope);
		selectAll(titleEl);
	}

	private finish(save: boolean): void {
		const editing = this.editing;
		if (!editing) return;
		this.editing = null;
		const { rowEl, titleEl, shown, text, scope } = editing;
		this.app.keymap.popScope(scope);
		rowEl.removeClass('is-being-renamed');
		rowEl.setAttribute('draggable', 'true');
		titleEl.removeAttribute('contenteditable');
		const newText = titleEl.getText().replace(/\s+/g, ' ').trim();
		const rename = save && newText !== '' && newText !== text;
		// Show the new name right away; the tree catches up once Obsidian has read the notes again.
		titleEl.setText(rename ? newText : shown);
		if (rename) editing.save(newText, text);
		this.onEnd();
	}
}

function selectAll(el: HTMLElement): void {
	const range = el.doc.createRange();
	range.selectNodeContents(el);
	const selection = el.win.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
	el.focus({ preventScroll: true });
}
