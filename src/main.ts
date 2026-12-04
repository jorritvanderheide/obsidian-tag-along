import { debounce, Notice, Plugin, TFile, TFolder } from 'obsidian';
import { LastResult } from './core/cache';
import { parseTagBookmark, TAG_LINK_ACTION } from './core/folder-actions';
import { UndoHistory } from './core/history';
import { fixFolderCase, renameFolderPaths } from './core/paths';
import type { PluginHost } from './host';
import { TagTree } from './core/tree';
import { NoteIndex } from './note-index';
import {
	applySettingsChange,
	DEFAULT_SETTINGS,
	dropUsedEmptyFolders,
	migrateSettings,
	reapplySettings,
	revertSettings,
	type SettingsChange,
	type SettingsUndo,
	settingsUndo,
	type TagAlongSettings,
} from './settings';
import { ownMenus } from './ui/menu-bridge';
import { TagAlongSettingTab } from './ui/settings-tab';
import { registerTagClicks } from './tag-clicks';
import { TagAlongView, VIEW_TYPE } from './ui/view';
import { isEmptyStep, runRedo, runUndo, type UndoStep, undoStep } from './undo';

/**
 * How many changes Undo, and Redo, can take back. They are kept in memory until Obsidian closes.
 * A step holds the full text of every note it changed, so renaming a tag in thousands of notes
 * makes one big step; a short history keeps the worst case small.
 */
const UNDO_LIMIT = 10;

export default class TagAlongPlugin extends Plugin implements PluginHost {
	settings: TagAlongSettings = DEFAULT_SETTINGS;
	readonly index = new NoteIndex(this.app, () => this.settings);
	/** One tree for all open views, rebuilt only when the notes or settings changed. */
	private readonly trees = new LastResult(
		(_version: number, settings: TagAlongSettings) => new TagTree(this.index.visibleNotes(), settings),
	);
	private settingTab!: TagAlongSettingTab;
	private readonly history = new UndoHistory<UndoStep>(UNDO_LIMIT);
	/** Set while a step is being undone or redone, so a second press doesn't race it. */
	private undoing = false;

	tree(): TagTree {
		return this.trees.get(this.index.version, this.settings);
	}

	private readonly refreshViews = debounce(
		() => {
			this.dropUsedEmptyFolders();
			for (const view of this.views()) view.refresh();
		},
		100,
		true,
	);

	async onload(): Promise<void> {
		const data: unknown = await this.loadData();
		this.settings = migrateSettings(data);

		this.registerView(VIEW_TYPE, (leaf) => new TagAlongView(leaf, this));
		this.registerHoverLinkSource(VIEW_TYPE, { display: 'Tag Along', defaultMod: true });
		this.addRibbonIcon('tags', 'Open Tag Along', () => void this.openView());
		this.settingTab = new TagAlongSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addCommand({
			id: 'open',
			name: 'Open',
			callback: () => void this.openView(),
		});
		this.addCommand({
			id: 'reveal-active-note',
			name: 'Reveal current note',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !this.tree().pathToNote(file.path)) return false;
				if (!checking) void this.revealNote(file.path);
				return true;
			},
		});
		this.addCommand({
			id: 'expand-all',
			name: 'Expand all folders',
			checkCallback: (checking) => this.withViews(checking, (view) => view.expandAll()),
		});
		this.addCommand({
			id: 'collapse-all',
			name: 'Collapse all folders',
			checkCallback: (checking) => this.withViews(checking, (view) => view.collapseAll()),
		});
		this.addCommand({
			id: 'toggle-compact-folders',
			name: 'Toggle compact folders',
			callback: () => void this.updateSettings((s) => ({ compactFolders: !s.compactFolders }), 'Toggled compact folders'),
		});
		this.addCommand({
			id: 'toggle-filter-folders',
			name: 'Toggle filter folders',
			callback: () => void this.updateSettings((s) => ({ filterFolders: !s.filterFolders }), 'Toggled filter folders'),
		});
		this.addCommand({
			id: 'undo',
			name: 'Undo last change',
			callback: () => void this.undo(),
		});
		this.addCommand({
			id: 'redo',
			name: 'Redo last undone change',
			callback: () => void this.redo(),
		});

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
				if (!(file instanceof TFile) || ownMenus.has(menu) || leaf?.view instanceof TagAlongView) return;
				if (!this.tree().pathToNote(file.path)) return;
				menu.addItem((item) =>
					item
						.setSection('view')
						.setTitle('Reveal in Tag Along')
						.setIcon('tags')
						.onClick(() => void this.revealNote(file.path)),
				);
			}),
		);
		registerTagClicks(this);
		// Bookmarks of tag folders are links that open the folder here.
		this.registerObsidianProtocolHandler(TAG_LINK_ACTION, (params) => {
			const tag = parseTagBookmark(params);
			if (tag) void this.revealTag(tag);
		});

		this.app.workspace.onLayoutReady(() => {
			void this.fixFolderCase();
			this.index.rebuild();
			this.refreshViews();
			this.registerIndexEvents();
			// Show the view once on a fresh install; after that the workspace layout remembers it.
			if (data === null) void this.app.workspace.ensureSideLeaf(VIEW_TYPE, 'left', { reveal: false });
		});
	}

	async onExternalSettingsChange(): Promise<void> {
		const data: unknown = await this.loadData();
		this.settings = migrateSettings(data);
		this.index.rebuild();
		this.settingTab.update();
		this.refreshViews();
	}

	/**
	 * Validates, saves and applies a settings change. Pass a function when the new value depends on
	 * the current settings, so a change never overwrites a newer one.
	 */
	async updateSettings(change: SettingsChange, undoLabel?: string): Promise<SettingsUndo | undefined> {
		const previous = this.settings;
		this.settings = applySettingsChange(previous, change);
		const undo = settingsUndo(previous, this.settings);
		if (!undo) {
			this.refreshViews();
			return undefined;
		}
		if (undoLabel !== undefined) this.remember(undoStep(undoLabel, { settings: undo }));
		await this.saveData(this.settings);
		if (previous.showNoteTitles !== this.settings.showNoteTitles) this.index.rebuild();
		// Lists in the settings tab are part of its definitions, which Obsidian only rebuilds on update().
		this.settingTab.update();
		this.refreshViews();
		return undo;
	}

	/**
	 * A folder made with New folder is kept by the settings only until a note shown in the tree has its
	 * tag; after that it goes away with its last note, like any other folder. Not an undo step: undoing
	 * the change that tagged the note empties the folder, which then goes away.
	 */
	private dropUsedEmptyFolders(): void {
		if (this.settings.emptyFolders.length === 0) return;
		const patch = dropUsedEmptyFolders(this.settings, this.index.visibleNotes().flatMap((note) => note.tags));
		// updateSettings refreshes the views again, which finds nothing more to drop.
		if (patch.emptyFolders) void this.updateSettings(patch);
	}

	remember(step: UndoStep): void {
		if (!isEmptyStep(step)) this.history.push(step);
	}

	/** Takes back the newest change, and says what was undone and what wasn't. */
	async undo(): Promise<void> {
		await this.travel('Undone', 'Nothing to undo', () => this.history.undo(), (step) =>
			runUndo(this.app, step, async (undo) => {
				await this.updateSettings((s) => revertSettings(s, undo));
			}),
		);
	}

	/** Does the newest undone change again, and says what was redone and what wasn't. */
	async redo(): Promise<void> {
		await this.travel('Redone', 'Nothing to redo', () => this.history.redo(), (step) =>
			runRedo(this.app, step, async (undo) => {
				await this.updateSettings((s) => reapplySettings(s, undo));
			}),
		);
	}

	/** Runs one undo or redo at a time: a second press waits for nothing and does nothing. */
	private async travel(
		done: string,
		empty: string,
		take: () => UndoStep | undefined,
		run: (step: UndoStep) => Promise<string[]>,
	): Promise<void> {
		if (this.undoing) return;
		const step = take();
		if (!step) {
			new Notice(empty);
			return;
		}
		this.undoing = true;
		try {
			const problems = await run(step);
			if (problems.length === 0) new Notice(`${done}: ${step.label}`);
			else new Notice(`Partly ${done.toLowerCase()}: ${step.label}. Left alone: ${problems.join('; ')}`, 10000);
		} finally {
			this.undoing = false;
		}
	}

	private registerIndexEvents(): void {
		this.registerEvent(
			this.app.metadataCache.on('changed', (file) => {
				if (this.index.update(file)) this.refreshViews();
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (file instanceof TFolder) {
					void this.onFolderRenamed(file.path, oldPath);
					return;
				}
				if (!(file instanceof TFile)) return;
				this.index.remove(oldPath);
				this.index.update(file);
				this.refreshViews();
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				// Notes inside a deleted folder may not get their own event.
				if (file instanceof TFolder) {
					this.index.rebuild();
					this.refreshViews();
				} else if (this.index.remove(file.path)) {
					this.refreshViews();
				}
			}),
		);
	}

	private async fixFolderCase(): Promise<void> {
		const existing = this.app.vault.getAllFolders(false).map((folder) => folder.path);
		await this.updateSettings((s) => ({
			includedFolders: fixFolderCase(s.includedFolders, existing),
			excludedFolders: fixFolderCase(s.excludedFolders, existing),
		}));
	}

	/** Notes inside a renamed folder may not get their own event, so re-read everything. */
	private async onFolderRenamed(newPath: string, oldPath: string): Promise<void> {
		this.index.rebuild();
		await this.updateSettings((s) => ({
			includedFolders: renameFolderPaths(s.includedFolders, oldPath, newPath),
			excludedFolders: renameFolderPaths(s.excludedFolders, oldPath, newPath),
		}));
	}

	async revealNote(path: string): Promise<void> {
		const view = await this.openView();
		if (!view?.revealNote(path)) new Notice("This note isn't shown in Tag Along.");
	}

	async revealTag(tag: string): Promise<void> {
		const view = await this.openView();
		if (!view?.revealTag(tag)) new Notice(`#${tag.replace(/^#/, '')} isn't shown in Tag Along.`);
	}

	private async openView(): Promise<TagAlongView | undefined> {
		const leaf = await this.app.workspace.ensureSideLeaf(VIEW_TYPE, 'left', { active: true, reveal: true });
		await leaf.loadIfDeferred();
		return leaf.view instanceof TagAlongView ? leaf.view : undefined;
	}

	/** Runs `action` on every open view; for commands that only make sense with a view open. */
	private withViews(checking: boolean, action: (view: TagAlongView) => void): boolean {
		const views = this.views();
		if (views.length === 0) return false;
		if (!checking) views.forEach(action);
		return true;
	}

	private views(): TagAlongView[] {
		return this.app.workspace
			.getLeavesOfType(VIEW_TYPE)
			.map((leaf) => leaf.view)
			.filter((view): view is TagAlongView => view instanceof TagAlongView);
	}
}
