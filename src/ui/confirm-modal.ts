import { type App, ButtonComponent, Modal } from 'obsidian';

/** Asks before something that changes many notes. Resolves to true when the user goes ahead. */
export function confirmChange(app: App, title: string, message: string, action: string, warning: boolean): Promise<boolean> {
	return new Promise((resolve) => {
		let answered = false;
		const modal = new Modal(app);
		const answer = (ok: boolean) => {
			answered = true;
			resolve(ok);
			modal.close();
		};
		modal.setTitle(title);
		modal.contentEl.createEl('p', { text: message });
		const buttonsEl = modal.contentEl.createDiv({ cls: 'modal-button-container' });
		const confirm = new ButtonComponent(buttonsEl).setButtonText(action).onClick(() => answer(true));
		if (warning) confirm.setDestructive().setCta();
		else confirm.setCta();
		new ButtonComponent(buttonsEl).setButtonText('Cancel').onClick(() => answer(false));
		modal.onClose = () => {
			if (!answered) resolve(false);
		};
		modal.open();
	});
}
