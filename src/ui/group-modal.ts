import { type App, Modal, Notice, Setting, SuggestModal } from 'obsidian';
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
		/** Whether a folder has the name already, so a new group can't. */
		private readonly isTaken: (name: string) => boolean,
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
		if (!choice.isNew) el.setText(choice.name);
		else if (this.isTaken(choice.name)) el.setText(`"${choice.name}" is a folder already. Type another name.`);
		else el.setText(`New group "${choice.name}"`);
	}

	onChooseSuggestion(choice: GroupChoice): void {
		if (choice.isNew && this.isTaken(choice.name)) {
			new Notice(takenNotice(choice.name));
			return;
		}
		this.onChoose(choice.name);
	}
}

/** Asks for a group's new name. Nothing happens when it is left empty or unchanged. */
export class RenameGroupModal extends Modal {
	constructor(
		app: App,
		private readonly current: string,
		/** Whether a folder or another group has the name already. */
		private readonly isTaken: (name: string) => boolean,
		private readonly onRename: (name: string) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Rename group');
		let value = this.current;
		const submit = () => {
			const name = groupName(value);
			// Only the case changing keeps the name the group already has.
			const same = name.toLowerCase() === this.current.toLowerCase();
			if (name !== '' && !same && this.isTaken(name)) {
				new Notice(takenNotice(name));
				return;
			}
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

/** Said when a group would get the name of a folder, which would stand for no tag in its settings. */
function takenNotice(name: string): string {
	return `A group can't be called "${name}", because a folder or another group has that name already. Choose another name.`;
}
