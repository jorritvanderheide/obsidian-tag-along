import { type App, FuzzySuggestModal } from 'obsidian';

/** Stands for the top of the tree among the tags. */
const TOP = '/';

/**
 * A searchable list of tag folders to move notes or a folder to, like "Move file to..." in the file
 * explorer. `/` is the top of the tree; choosing it passes undefined.
 */
export class TagMoveModal extends FuzzySuggestModal<string> {
	constructor(
		app: App,
		private readonly tags: string[],
		private readonly onChoose: (tag: string | undefined) => void,
	) {
		super(app);
		this.setPlaceholder('Type a tag folder...');
	}

	getItems(): string[] {
		return [TOP, ...this.tags];
	}

	getItemText(tag: string): string {
		return tag;
	}

	onChooseItem(tag: string): void {
		this.onChoose(tag === TOP ? undefined : tag);
	}
}
