import { type App, Menu, type TFolder } from 'obsidian';
import { createsInFolder, iconName, isMoveItem, type MenuItemInfo } from '../core/folder-actions';

/** The sections of the core file explorer's menus, in its order, so items from other plugins land where they do there. */
const EXPLORER_SECTIONS = ['title', 'open', 'action-primary', 'action', 'info', 'info.copy', 'view', 'system', '', 'danger'];

/** The source Obsidian's file explorer passes with its menus; plugins check it to add their items. */
export const EXPLORER_SOURCE = 'file-explorer-context-menu';

/** Menus Tag Along shows, so its own `file-menu` handler can leave them alone. */
export const ownMenus = new WeakSet<Menu>();

// UNTOUCHABLE: Obsidian has no public API to read the items of a menu. This reads the internal
// fields `Menu.items`, `Menu.addSections`, `Menu.setSectionSubmenu` and, on items, `section`,
// `callback`, `titleEl`, `iconEl` and `submenu`, as Obsidian 1.15.1 has them. Everything is checked
// before use: if Obsidian changes them, the menus lose other plugins' New... items and Move is left
// as Obsidian made it, but nothing breaks.
interface InternalItem {
	section?: unknown;
	callback?: unknown;
	titleEl: HTMLElement;
	iconEl?: unknown;
	submenu?: unknown;
}

interface InternalMenu {
	items?: unknown;
	addSections?: unknown;
	setSectionSubmenu?: unknown;
}

function internalItems(menu: Menu): InternalItem[] {
	const items = (menu as unknown as InternalMenu).items;
	if (!Array.isArray(items)) return [];
	return items.filter((item): item is InternalItem => {
		const titleEl = (item as { titleEl?: unknown } | null)?.titleEl;
		return titleEl instanceof HTMLElement;
	});
}

function describe(item: InternalItem): MenuItemInfo {
	const svg = item.iconEl instanceof HTMLElement ? item.iconEl.querySelector('svg') : null;
	return {
		section: typeof item.section === 'string' ? item.section : '',
		title: item.titleEl.textContent ?? '',
		icon: svg ? iconName(Array.from(svg.classList)) : undefined,
	};
}

/** A menu with the core file explorer's sections, in its order. */
export function explorerMenu(): Menu {
	const menu = new Menu();
	const internal = menu as unknown as InternalMenu;
	if (typeof internal.addSections === 'function') internal.addSections.call(menu, EXPLORER_SECTIONS);
	ownMenus.add(menu);
	return menu;
}

/** Shows the items of `section` in a submenu, like Copy path in the file explorer. */
export function setSectionSubmenu(menu: Menu, section: string, title: string, icon: string): void {
	const internal = menu as unknown as InternalMenu;
	if (typeof internal.setSectionSubmenu === 'function') internal.setSectionSubmenu.call(menu, section, { title, icon });
}

/**
 * Adds the items that Obsidian and other plugins put in the menu of `folder` in the file explorer
 * and that make something new in it, such as New canvas or Create new drawing. Items that do
 * something to the folder itself are left out, and so are items with a submenu. `beforeClick` runs
 * before an item does its work.
 */
export function addCreatorItems(app: App, menu: Menu, folder: TFolder, beforeClick: () => void): void {
	const scratch = new Menu();
	app.workspace.trigger('file-menu', scratch, folder, EXPLORER_SOURCE, null);
	for (const item of internalItems(scratch)) {
		const info = describe(item);
		const callback = item.callback;
		if (!createsInFolder(info) || typeof callback !== 'function' || item.submenu) continue;
		menu.addItem((added) => {
			added
				.setSection(info.section)
				.setTitle(info.title)
				.onClick((evt) => {
					beforeClick();
					(callback as (evt: MouseEvent | KeyboardEvent) => unknown)(evt);
				});
			if (info.icon) added.setIcon(info.icon);
		});
	}
}

/** Points Obsidian's own "Move file to..." or "Move N items to..." in `menu` at `run` instead. */
export function redirectMoveItem(menu: Menu, run: () => void): void {
	for (const item of internalItems(menu)) {
		if (isMoveItem(describe(item))) item.callback = () => run();
	}
}
