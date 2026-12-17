import { type App, Modal, Setting, SuggestModal } from 'obsidian';
import { groupName } from '../settings';

/** One choice in the group picker: an existing group, or a new one named by what was typed. */
interface GroupChoice {
	name: string;
	isNew: boolean;
}

/**
 * Picks the group to put a folder in: one of the existing groups, or a new one named by what you
 * type. A name is kept as typed, apart from a `#` in front and slashes, which `groupName` takes out.
 */
export class GroupModal extends SuggestModal<GroupChoice> {
	constructor(
		app: App,
		private readonly existing: readonly string[],
		private readonly onChoose: (name: string) => void,
	) {
		super(app);
		this.setPlaceholder('Choose a group, or type a name for a new one...');
		this.emptyStateText = 'Type a name for the new group.';
	}

	getSuggestions(query: string): GroupChoice[] {
		const typed = groupName(query);
		const lower = typed.toLowerCase();
		const matches = this.existing.filter((name) => name.toLowerCase().includes(lower)).map((name) => ({ name, isNew: false }));
		const exists = this.existing.some((name) => name.toLowerCase() === lower);
		return typed === '' || exists ? matches : [...matches, { name: typed, isNew: true }];
	}

	renderSuggestion(choice: GroupChoice, el: HTMLElement): void {
		el.setText(choice.isNew ? `New group "${choice.name}"` : choice.name);
	}

	onChooseSuggestion(choice: GroupChoice): void {
		this.onChoose(choice.name);
	}
}

/** Asks for a group's new name. Nothing happens when it is left empty or unchanged. */
export class RenameGroupModal extends Modal {
	constructor(
		app: App,
		private readonly current: string,
		private readonly onRename: (name: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Rename group');
		let value = this.current;
		const submit = () => {
			const name = groupName(value);
			this.close();
			if (name !== '' && name !== this.current) this.onRename(name);
		};
		new Setting(this.contentEl).setName('Name').addText((text) => {
			text.setValue(this.current).onChange((typed) => (value = typed));
			text.inputEl.addEventListener('keydown', (evt) => {
				if (evt.key !== 'Enter') return;
				evt.preventDefault();
				submit();
			});
			window.setTimeout(() => text.inputEl.select(), 0);
		});
		new Setting(this.contentEl).addButton((button) => button.setButtonText('Rename').setCta().onClick(submit));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
