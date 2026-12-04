import {
	type App,
	PluginSettingTab,
	type SettingDefinitionAddItem,
	type SettingDefinitionItem,
	type SettingDefinitionList,
	type TFolder,
} from 'obsidian';
import type { TagFormat } from '../core/tag-format';
import type TagAlongPlugin from '../main';
import type { TagAlongSettings } from '../settings';
import { ChoiceModal } from './choice-modal';

type FolderListKey = 'includedFolders' | 'excludedFolders';
type TagListKey =
	| 'hiddenFolders'
	| 'filterOnlyFolders'
	| 'topLevelFolders'
	| 'exclusiveFolders'
	| 'flatFolders'
	| 'folderOrder'
	| 'folderOrderEnd'
	| 'excludedTags';
type ListKey = TagListKey | FolderListKey;

/** The names the settings show, for what Undo and Redo say they took back. */
const LIST_NAMES: Record<ListKey, string> = {
	folderOrder: 'Folder order',
	folderOrderEnd: 'Pinned to the bottom',
	topLevelFolders: 'Top-level folders',
	flatFolders: 'Flat folders',
	exclusiveFolders: 'Exclusive folders',
	filterOnlyFolders: 'Filter-only folders',
	hiddenFolders: 'Hidden folders',
	includedFolders: 'Included folders',
	excludedFolders: 'Excluded folders',
	excludedTags: 'Excluded tags',
};

const CONTROL_NAMES: Partial<Record<keyof TagAlongSettings, string>> = {
	compactFolders: 'Compact folders',
	filterFolders: 'Filter folders',
	showUntagged: 'Show untagged notes',
	showNoteTitles: 'Show note titles',
	showNoteCount: 'Show note counts',
	tagFormat: 'Format for written tags',
	openTagsInExplorer: 'Open tags in Tag Along',
};

export class TagAlongSettingTab extends PluginSettingTab {
	icon = 'tags';

	constructor(
		app: App,
		private readonly plugin: TagAlongPlugin,
	) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		// Obsidian keeps these definitions from when the plugin loaded, so everything that can change
		// (tags in the vault, counts) is read when it is shown or clicked.
		const settings = () => this.plugin.settings;
		const allTags = () => this.plugin.index.allTags();
		const topLevelNames = () => settings().topLevelFolders.map((tag) => tag.slice(tag.lastIndexOf('/') + 1));
		return [
			{
				type: 'group',
				heading: 'Folders',
				items: [
					{
						name: 'Compact folders',
						desc: 'Show a folder and its only sub-folder as one entry, like "project/website", when the folder has no notes of its own.',
						control: { type: 'toggle', key: 'compactFolders' },
					},
					{
						name: 'Filter folders',
						desc: "Inside a folder, show your other top-level tags as grey folders below the notes. Open one to narrow the folder's notes down by that tag.",
						control: { type: 'toggle', key: 'filterFolders' },
					},
					{
						type: 'page',
						name: 'Folder order',
						desc: 'Folders you dragged into place come first, and folders you pinned to the bottom come last. All the others follow the sort order, in between. To put one back in sort order, remove it here, or right-click it and choose "Follow sort order".',
						displayValue: () =>
							countLabel(settings().folderOrder.length + settings().folderOrderEnd.length, 'folder', 'folders'),
						items: [
							{
								...this.list(
									'folderOrder',
									settings().folderOrder.map((tag) => `#${tag}`),
									'No folders in your own order yet. Drag a folder in the tree to put it where you want it.',
								),
								heading: 'Shown first',
							},
							{
								...this.list(
									'folderOrderEnd',
									settings().folderOrderEnd.map((tag) => `#${tag}`),
									'No pinned folders yet. Drag a folder below all the others, or right-click it and choose "Pin to bottom".',
								),
								heading: 'Pinned to the bottom',
							},
						],
					},
					{
						type: 'page',
						name: 'Top-level folders',
						desc: 'These sub-tags leave their parent and get a folder of their own at the top of the tree. If you add "project/reading" and already have a top-level "reading" folder, the two become one. Moved folders aren\'t offered as filter folders. You can also right-click a folder and choose "Move to top level".',
						displayValue: () => countLabel(settings().topLevelFolders.length, 'folder', 'folders'),
						items: [
							this.tagList(
								'topLevelFolders',
								() => allTags().filter((tag) => tag.includes('/')),
								'Add a folder',
								'Choose a sub-tag to move...',
								'No folders moved to the top level.',
							),
						],
					},
					{
						type: 'page',
						name: 'Flat folders',
						desc: 'These folders list every note below them, from their sub-tags too, instead of showing sub-folders. You can also right-click a folder and choose "Flatten folder".',
						displayValue: () => countLabel(settings().flatFolders.length, 'folder', 'folders'),
						items: [
							this.tagList(
								'flatFolders',
								() => withSubTags(allTags()),
								'Flatten a folder',
								'Choose a folder to flatten...',
								'No flat folders.',
							),
						],
					},
					{
						type: 'page',
						name: 'Exclusive folders',
						desc: 'Add "inbox" here, and a note tagged "inbox" only shows up in that folder until you take the tag off. Its other tags are ignored, in the tree and in filter folders. Sub-tags count too, so this also covers notes tagged "inbox/later". You can also right-click a folder and choose "Keep notes only here".',
						displayValue: () => countLabel(settings().exclusiveFolders.length, 'folder', 'folders'),
						items: [
							this.tagList(
								'exclusiveFolders',
								allTags,
								'Add a folder',
								'Choose a tag to make exclusive...',
								'No exclusive folders.',
							),
						],
					},
					{
						type: 'page',
						name: 'Filter-only folders',
						desc: 'This is for top-level tags you only filter by, like "status" or "priority". They lose their folder at the top of the tree, and only show up as grey filter folders inside other folders. With filter folders off, they don\'t show up at all. A note with no other tags counts as untagged. You can also right-click a top-level folder and choose "Show only as filter".',
						displayValue: () => countLabel(settings().filterOnlyFolders.length, 'folder', 'folders'),
						items: [
							this.tagList(
								'filterOnlyFolders',
								// Folders moved to the top level are never offered as filters.
								() => allTags().filter((tag) => !tag.includes('/') && !topLevelNames().includes(tag)),
								'Add a folder',
								'Choose a top-level tag to show only as a filter...',
								'No filter-only folders.',
							),
						],
					},
					{
						type: 'page',
						name: 'Hidden folders',
						desc: 'These tags and their sub-tags get no folder, and no filter folder either. Their notes still show up under their other tags, and a note with no other tags counts as untagged. A sub-tag you moved to the top level stays visible, even when you hide its parent. You can also right-click a folder and choose "Hide folder".',
						displayValue: () => countLabel(settings().hiddenFolders.length, 'folder', 'folders'),
						items: [
							this.tagList(
								'hiddenFolders',
								() => [...new Set([...allTags(), ...topLevelNames()])].sort(),
								'Hide a folder',
								'Choose a tag to hide...',
								'No hidden folders.',
							),
						],
					},
					{
						name: 'Show untagged notes',
						desc: 'List notes without any tags at the top of the tree.',
						control: { type: 'toggle', key: 'showUntagged' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Notes',
				items: [
					{
						name: 'Show note titles',
						desc: 'Show the "title" property or the first heading of a note instead of its file name.',
						control: { type: 'toggle', key: 'showNoteTitles' },
					},
					{
						name: 'Show note counts',
						desc: 'Show how many notes are in each folder.',
						control: { type: 'toggle', key: 'showNoteCount' },
					},
					{
						name: 'Format for written tags',
						desc: 'Where Tag Along writes tags it adds.',
						control: {
							type: 'dropdown',
							key: 'tagFormat',
							options: {
								'frontmatter-inline': 'Frontmatter inline',
								'frontmatter-list': 'Frontmatter list',
								'body-inline': 'Body inline',
								'body-list': 'Body list',
							} satisfies Record<TagFormat, string>,
						},
					},
					{
						name: 'Open tags in Tag Along',
						desc: 'Clicking a tag in a note opens its folder here, instead of searching for it. Hold Ctrl or Cmd while clicking to search as usual.',
						control: { type: 'toggle', key: 'openTagsInExplorer' },
					},
				],
			},
			{
				type: 'group',
				heading: 'Which notes to show',
				items: [
					{
						type: 'page',
						name: 'Included folders',
						desc: 'Only notes inside these folders, including their sub-folders, show up in the tree. Leave it empty for the whole vault.',
						displayValue: () =>
							settings().includedFolders.length === 0
								? 'Whole vault'
								: countLabel(settings().includedFolders.length, 'folder', 'folders'),
						items: [this.folderList('includedFolders', 'Include a folder', 'No included folders yet, so the tree shows the whole vault.')],
					},
					{
						type: 'page',
						name: 'Excluded folders',
						desc: "Notes inside these folders, including their sub-folders, are left out, even when they're inside an included folder.",
						displayValue: () => countLabel(settings().excludedFolders.length, 'folder', 'folders'),
						items: [this.folderList('excludedFolders', 'Exclude a folder', 'No excluded folders.')],
					},
					{
						type: 'page',
						name: 'Excluded tags',
						desc: 'Notes with any of these tags are left out of the tree. Sub-tags count too, so excluding "archive" also leaves out notes tagged "archive/2024".',
						displayValue: () => countLabel(settings().excludedTags.length, 'tag', 'tags'),
						items: [
							this.tagList(
								'excludedTags',
								allTags,
								'Exclude a tag',
								'Choose a tag to exclude...',
								'No excluded tags.',
							),
						],
					},
				],
			},
		];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const name = CONTROL_NAMES[key as keyof TagAlongSettings] ?? key;
		await this.plugin.updateSettings({ [key]: value }, `Changed ${name}`);
	}

	private list(key: ListKey, names: string[], emptyState: string, addItem?: SettingDefinitionAddItem): SettingDefinitionList {
		return {
			type: 'list',
			emptyState,
			addItem,
			onDelete: (index) => {
				void this.plugin.updateSettings(
					(s) => ({ [key]: s[key].filter((_, i) => i !== index) }),
					`Removed ${names[index] ?? 'an entry'} from ${LIST_NAMES[key]}`,
				);
			},
			items: names.map((name) => ({ name })),
		};
	}

	private tagList(
		key: TagListKey,
		choices: () => string[],
		addLabel: string,
		placeholder: string,
		emptyState: string,
	): SettingDefinitionList {
		const action = () =>
			this.pick(
				choices().filter((tag) => !this.plugin.settings[key].includes(tag)),
				(tag) => `#${tag}`,
				placeholder,
				(tag) => this.addTo(key, tag),
			);
		return this.list(
			key,
			this.plugin.settings[key].map((tag) => `#${tag}`),
			emptyState,
			{ name: addLabel, action },
		);
	}

	private folderList(key: FolderListKey, addLabel: string, emptyState: string): SettingDefinitionList {
		const action = () =>
			this.pick(
				this.app.vault.getAllFolders(false).filter((folder) => !this.plugin.settings[key].includes(folder.path)),
				(folder: TFolder) => folder.path,
				'Choose a folder...',
				(folder) => this.addTo(key, folder.path),
			);
		return this.list(key, this.plugin.settings[key], emptyState, { name: addLabel, action });
	}

	private pick<T>(items: T[], textOf: (item: T) => string, placeholder: string, onChoose: (item: T) => void): void {
		new ChoiceModal(this.app, items, textOf, placeholder, onChoose).open();
	}

	private addTo(key: ListKey, value: string): void {
		const name = key === 'includedFolders' || key === 'excludedFolders' ? value : `#${value}`;
		void this.plugin.updateSettings((s) => ({ [key]: [...s[key], value] }), `Added ${name} to ${LIST_NAMES[key]}`);
	}
}

/** The tags that have sub-tags: only those have sub-folders to flatten. */
function withSubTags(tags: string[]): string[] {
	const parents = new Set(tags.filter((tag) => tag.includes('/')).map((tag) => tag.slice(0, tag.lastIndexOf('/'))));
	return tags.filter((tag) => parents.has(tag));
}

function countLabel(count: number, singular: string, plural: string): string {
	if (count === 0) return 'None';
	return `${count} ${count === 1 ? singular : plural}`;
}
