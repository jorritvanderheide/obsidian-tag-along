import { type App, type EventRef, Notice, TFile } from 'obsidian';
import { NewFileWatch } from './core/new-file-watch';
import type { TagFormat } from './core/tag-format';
import { copyNotes, notesText } from './tag-edits';
import { type UndoStep, undoStep } from './undo';

/** How long after a New... item is clicked the file it makes still counts. Long enough to pick a template. */
const WAIT_FOR_FILE_MS = 60_000;
/** A new file is tagged once nothing has written to it for this long, so a template filling it in doesn't undo the tag. */
const QUIET_MS = 600;
/** Tag a new file after this long even if something keeps writing to it. */
const MAX_SETTLE_MS = 10_000;

/**
 * Puts the file that another plugin's New... item makes into a tag folder. Those items make the file
 * in a real folder and open it; the first file created and then opened after the click gets the tag
 * folder's tag. A file only created, such as a note that sync brings in, is left alone. A file that
 * can't hold tags, such as a canvas, stays where it was made, and the user is told.
 */
export class NewFileTagger {
	private pending: { vaultRefs: EventRef[]; openRef: EventRef; timer: number } | null = null;

	constructor(
		private readonly app: App,
		private readonly format: () => TagFormat,
		private readonly remember: (step: UndoStep) => void,
	) {}

	/** Gives `tag` to the next file created and then opened in the next minute. */
	arm(tag: string): void {
		if (tag.trim() === '') throw new Error('Tag Along: a new file needs a tag to go into');
		this.disarm();
		const watch = new NewFileWatch();
		const vaultRefs = [
			this.app.vault.on('create', (file) => {
				if (file instanceof TFile) watch.created(file.path);
			}),
			this.app.vault.on('rename', (file, oldPath) => {
				if (file instanceof TFile) watch.renamed(oldPath, file.path);
			}),
		];
		const openRef = this.app.workspace.on('file-open', (file) => {
			if (!file || !watch.opened(file.path)) return;
			this.disarm();
			void this.tag(file, tag);
		});
		const timer = window.setTimeout(() => this.disarm(), WAIT_FOR_FILE_MS);
		this.pending = { vaultRefs, openRef, timer };
	}

	disarm(): void {
		if (!this.pending) return;
		for (const ref of this.pending.vaultRefs) this.app.vault.offref(ref);
		this.app.workspace.offref(this.pending.openRef);
		window.clearTimeout(this.pending.timer);
		this.pending = null;
	}

	private async tag(file: TFile, tag: string): Promise<void> {
		if (file.extension !== 'md') {
			new Notice(`${file.name} can't hold tags, so it was made in ${file.parent?.path ?? '/'} and isn't in #${tag}.`);
			return;
		}
		await this.settled(file);
		if (!this.app.vault.getFileByPath(file.path)) return;
		const edits = await copyNotes(this.app, this.format(), [file], tag);
		this.remember(undoStep(`Added #${tag} to ${notesText(edits.length)}`, { edits }));
	}

	/** Waits until nothing has written to `file` for a moment and Obsidian has read it. */
	private settled(file: TFile): Promise<void> {
		return new Promise((resolve) => {
			const started = Date.now();
			let timer = 0;
			const done = () => {
				this.app.vault.offref(ref);
				window.clearTimeout(timer);
				resolve();
			};
			const wait = () => {
				window.clearTimeout(timer);
				timer = window.setTimeout(() => {
					const read = this.app.metadataCache.getFileCache(file) !== null;
					if (read || Date.now() - started > MAX_SETTLE_MS) done();
					else wait();
				}, Math.min(QUIET_MS, Math.max(0, MAX_SETTLE_MS - (Date.now() - started))));
			};
			const ref = this.app.vault.on('modify', (changed) => {
				if (changed.path === file.path && Date.now() - started < MAX_SETTLE_MS) wait();
			});
			wait();
		});
	}
}
