import type { App } from 'obsidian';

// UNTOUCHABLE: Obsidian has no public API for its core Search and Bookmarks plugins. This reaches
// them through the internal `app.internalPlugins.getEnabledPluginById`, and uses their
// `openGlobalSearch`, `addItem`, `removeItem` and `urlBookmarkLookup`, as Obsidian 1.15.1 has them.
// Each is checked before use: if one is missing, the menu item that needs it isn't shown, the same
// as in the file explorer when the core plugin is off.

/** A bookmark of a link, as core Bookmarks stores it. */
export interface UrlBookmark {
	type: 'url';
	ctime: number;
	url: string;
	title: string;
}

interface Bookmarks {
	addItem(item: UrlBookmark): void;
	removeItem(item: UrlBookmark): void;
	urlBookmarkLookup: Record<string, UrlBookmark | undefined>;
}

function enabledCorePlugin(app: App, id: string): Record<string, unknown> | undefined {
	const plugins = (app as unknown as { internalPlugins?: { getEnabledPluginById?: unknown } }).internalPlugins;
	if (typeof plugins?.getEnabledPluginById !== 'function') return undefined;
	const plugin: unknown = plugins.getEnabledPluginById.call(plugins, id);
	return typeof plugin === 'object' && plugin !== null ? (plugin as Record<string, unknown>) : undefined;
}

/** Opens core Search with `query`, or returns undefined when Search is off. */
export function globalSearch(app: App): ((query: string) => void) | undefined {
	const search = enabledCorePlugin(app, 'global-search');
	const open = search?.openGlobalSearch;
	if (typeof open !== 'function') return undefined;
	return (query) => {
		if (query.trim() === '') throw new Error('Tag Along: an empty search finds nothing');
		open.call(search, query);
	};
}

/** Core Bookmarks, or undefined when it is off. */
export function bookmarks(app: App): Bookmarks | undefined {
	const plugin = enabledCorePlugin(app, 'bookmarks');
	if (
		typeof plugin?.addItem !== 'function' ||
		typeof plugin.removeItem !== 'function' ||
		typeof plugin.urlBookmarkLookup !== 'object' ||
		plugin.urlBookmarkLookup === null
	) {
		return undefined;
	}
	return plugin as unknown as Bookmarks;
}
