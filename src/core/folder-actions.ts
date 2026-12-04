import { isTagOrChild, normalizeTag } from './tags';

/** A menu item as other plugins and Obsidian add it to the file menu. */
export interface MenuItemInfo {
	section: string;
	title: string;
	/** The name of its icon, such as `lucide-folder-tree`. */
	icon?: string;
}

/**
 * Whether an item that another plugin added to the menu of a folder makes something new in it, as
 * opposed to doing something to the folder. A tag folder isn't a folder, so only these make sense
 * there. Obsidian puts New note, New canvas and New base in the section `action-primary`; plugins
 * that don't pick a section are judged by a title that starts with "New" or "Create".
 */
export function createsInFolder(item: MenuItemInfo): boolean {
	return item.section === 'action-primary' || /^(new|create)\b/i.test(item.title.trim());
}

/** The icon name among the classes of a drawn icon: `svg-icon lucide-folder-tree` -> `lucide-folder-tree`. */
export function iconName(classes: readonly string[]): string | undefined {
	return classes.find((name) => name !== 'svg-icon');
}

/**
 * Whether an item is Obsidian's own "Move file to..." or "Move N items to...". Its title depends on
 * the language, so it is known by its section and icon.
 */
export function isMoveItem(item: MenuItemInfo): boolean {
	return item.section === 'action' && item.icon === 'lucide-folder-tree';
}

/**
 * The tags a folder or note can move to: every tag with its parents, sorted, without the folder of
 * `moving` and the folders inside it. Keeps the first spelling of a tag.
 */
export function moveTargets(tags: readonly string[], moving: string | undefined): string[] {
	const skip = moving === undefined ? undefined : normalizeTag(moving);
	const found = new Map<string, string>();
	for (const tag of tags) {
		const levels = tag.replace(/^#/, '').split('/');
		for (let i = 1; i <= levels.length; i++) {
			const parent = levels.slice(0, i).join('/');
			const key = parent.toLowerCase();
			if (parent === '' || found.has(key) || (skip !== undefined && isTagOrChild(key, skip))) continue;
			found.set(key, parent);
		}
	}
	return [...found.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, tag]) => tag);
}

/** The search that finds the notes of a tag folder, the tags below it included. */
export function tagSearchQuery(tag: string): string {
	return `tag:#${tag.replace(/^#/, '')}`;
}

/** The action of the `obsidian://` links that open a tag folder in Tag Along. */
export const TAG_LINK_ACTION = 'tag-along';

/** A link that opens the folder of `tag` in Tag Along; bookmarks of tag folders are these. */
export function tagBookmarkUrl(vault: string, tag: string): string {
	return `obsidian://${TAG_LINK_ACTION}?vault=${encodeURIComponent(vault)}&tag=${encodeURIComponent(tag)}`;
}

/** The tag of a Tag Along link, from what Obsidian passes to the link's handler. */
export function parseTagBookmark(params: Record<string, string | undefined>): string | undefined {
	const tag = params.tag?.trim().replace(/^#/, '');
	return tag ? tag : undefined;
}
