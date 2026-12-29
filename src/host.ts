import type { App } from 'obsidian';
import type { TagTree } from './core/tree';
import type { SettingsChange, TagAlongSettings } from './settings';

/**
 * What the pane and its menus need from the plugin: the settings, a way to change them, and the
 * tree that all views share. The plugin provides it; the settings tab takes the plugin itself,
 * as Obsidian's `PluginSettingTab` asks for it.
 */
export interface PluginHost {
	readonly app: App;
	readonly settings: TagAlongSettings;
	updateSettings(change: SettingsChange): Promise<void>;
	/** Whether the vault's tags have been read, which happens once, when Obsidian's layout is first ready. */
	readonly ready: boolean;
	tree(): TagTree;
}
