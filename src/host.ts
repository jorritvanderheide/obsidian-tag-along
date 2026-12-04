import type { App } from 'obsidian';
import type { TagTree } from './core/tree';
import type { SettingsChange, SettingsUndo, TagAlongSettings } from './settings';
import type { UndoStep } from './undo';

/**
 * What the pane and its menus need from the plugin: the settings, a way to change them, the tree
 * that all views share, and the undo history. The plugin provides it; the settings tab takes the
 * plugin itself, as Obsidian's `PluginSettingTab` asks for it.
 */
export interface PluginHost {
	readonly app: App;
	readonly settings: TagAlongSettings;
	/**
	 * Changes the settings and returns what changed. With `undoLabel`, the change is remembered as
	 * its own step, so Undo takes it back.
	 */
	updateSettings(change: SettingsChange, undoLabel?: string): Promise<SettingsUndo | undefined>;
	tree(): TagTree;
	/** Remembers a change made in the tree, so Undo takes it back. Empty steps are dropped. */
	remember(step: UndoStep): void;
	/** Takes back the last change made in the tree. */
	undo(): Promise<void>;
	/** Does the last undone change again. */
	redo(): Promise<void>;
}
