import { isTagOrChild, lastSegment, namespaceOf, type NoteEntry, normalizeTag } from './tags';

export interface TagMapOptions {
	/** Tags that, with their sub-tags, get no folder. Notes still appear under their other tags. */
	hiddenFolders: string[];
	/**
	 * Sub-tags that move out of their parent and become top-level folders of their own, as if they
	 * had been written without their parent.
	 */
	topLevelFolders: string[];
	/** Tags that, with their sub-tags, keep their notes to themselves: those notes get no other folder. */
	exclusiveFolders: string[];
	/**
	 * Groups of top-level folders shown inside a folder of their own: with `source` in the group
	 * "Filed", `source/own` is shown as `Filed/source/own`. Members are tags as written in notes, so
	 * a moved sub-tag is `foo/bar`.
	 */
	folderGroups?: readonly FolderGroup[];
	/** Top-level tags shown only as filters. Never put in a group: they have no folder to put there. */
	filterOnlyFolders?: readonly string[];
}

/** A folder of top-level folders. `name` is shown as typed; `tags` are its members, as written in notes. */
export interface FolderGroup {
	name: string;
	tags: string[];
}

/**
 * Decides which tags each note has in the tree: tags below a sub-tag moved to the top level are
 * rewritten as if they had no parent, tags in a folder group get the group as their parent, hidden
 * folders are dropped, and a note in an exclusive folder keeps only the tags of that folder. Also
 * maps tree folders back to the tags they came from.
 */
export class TagMap {
	private readonly tags = new Map<NoteEntry, { shown: string[]; lower: string[] }>();
	/** Moved sub-tags, deepest first so nested ones win. */
	private readonly moved: string[];
	/** Top-level names that also exist without any moved tag. */
	private readonly plainNamespaces = new Set<string>();
	/** Moved sub-tags by the top-level name they get, deepest first. */
	private readonly movedByName = new Map<string, string[]>();
	/** Exclusive folders, as their tags are shown in the tree. */
	private readonly exclusive: string[];
	/** The group each top-level folder is in, by the name the folder is shown with. */
	private readonly groupOf = new Map<string, string>();
	/** Each group's name as typed, by its lower-case key. */
	private readonly groupNames = new Map<string, string>();
	/** The setting entry that put each folder in its group, by the name the folder is shown with. */
	private readonly memberEntry = new Map<string, string>();
	/**
	 * The names a group can't have: the top-level names the notes give folders and every namespace
	 * written in them. Worked out once, when there are groups to read or a name to check.
	 */
	private namesCache: Set<string> | undefined;

	constructor(
		private readonly notes: NoteEntry[],
		private readonly options: TagMapOptions,
	) {
		this.moved = [...options.topLevelFolders].sort((a, b) => b.split('/').length - a.split('/').length);
		for (const tag of this.moved) addOnce(this.movedByName, lastSegment(tag), tag);
		this.addGroups(options.folderGroups ?? [], options.filterOnlyFolders ?? []);
		this.exclusive = this.shownTags(options.exclusiveFolders);
		for (const note of notes) this.tags.set(note, this.map(note.tags));
	}

	/** The tags of a note as shown in the tree, in their original spelling. */
	tagsOf(note: NoteEntry): string[] {
		return this.tags.get(note)?.shown ?? [];
	}

	/** The same tags as `tagsOf`, lower-cased, in the same order. */
	lowerTagsOf(note: NoteEntry): string[] {
		return this.tags.get(note)?.lower ?? [];
	}

	/**
	 * The tag a folder stands for, or null when it stands for none: a group, a folder in a group that
	 * merged with a tag of the group's name, or a moved tag merged with a namespace of the same name.
	 */
	originalTag(tag: string): string | null {
		const group = namespaceOf(tag);
		if (!this.groupNames.has(group)) return this.ungroupedOriginal(tag);
		// A group shares its name with no folder (`addGroups`), so only the group itself stands for no tag.
		if (tag === group) return null;
		return this.ungroupedOriginal(tag.slice(group.length + 1));
	}

	/** Whether a top-level folder is a group. */
	isGroup(tag: string): boolean {
		return this.groupNames.has(tag);
	}

	/** Whether a folder is one of a group's members, directly inside it. */
	isGroupMember(tag: string): boolean {
		const slash = tag.indexOf('/');
		return slash !== -1 && tag.indexOf('/', slash + 1) === -1 && this.groupNames.has(tag.slice(0, slash));
	}

	/**
	 * The name a group's tags are filtered by: the group and the member, like `filed/type`. Any other
	 * tag goes by its top-level name, as before. Filter folders inside a member offer the group's other
	 * members, which the group's own name would hide.
	 */
	filterKeyOf(tag: string): string {
		if (this.groupNames.size === 0) return namespaceOf(tag);
		const slash = tag.indexOf('/');
		const namespace = slash === -1 ? tag : tag.slice(0, slash);
		if (slash === -1 || !this.groupNames.has(namespace)) return namespace;
		const end = tag.indexOf('/', slash + 1);
		return end === -1 ? tag : tag.slice(0, end);
	}

	/**
	 * The entry in a group's settings that put a folder in it, for a folder directly in a group, as
	 * shown (`filed/source`). A merged folder has one entry, which may be the moved or the plain tag.
	 */
	memberTag(tag: string): string | undefined {
		return this.isGroupMember(tag) ? this.memberEntry.get(tag.slice(tag.indexOf('/') + 1)) : undefined;
	}

	/**
	 * Whether a group can't be called `name` (lower-case or not): it is empty or a path, or a folder
	 * already has the name: a tag the notes use at the top, a moved folder, a filter-only tag, or a
	 * folder in a group. An existing group's name isn't taken; choosing it joins that group.
	 */
	nameTaken(name: string): boolean {
		const key = normalizeTag(name);
		if (key === '' || key.includes('/')) return true;
		return this.topLevelNames().has(key) || this.groupOf.has(key) || (this.options.filterOnlyFolders ?? []).includes(key);
	}

	/**
	 * The entries that can join a group, as written in notes: top-level tags and moved sub-tags whose
	 * folder isn't in a group, a group or filter-only. Sorted.
	 */
	groupChoices(tags: readonly string[]): string[] {
		const filterOnly = this.options.filterOnlyFolders ?? [];
		const free = (name: string) => !this.groupOf.has(name) && !this.groupNames.has(name) && !filterOnly.includes(name);
		const plain = tags.filter((tag) => !tag.includes('/') && free(tag));
		const moved = this.moved.filter((tag) => free(lastSegment(tag)));
		return [...new Set([...plain, ...moved])].sort();
	}

	/** The group's name as typed, for a group key (lower-case). */
	groupName(tag: string): string | undefined {
		return this.groupNames.get(tag);
	}

	/** `originalTag` for a tag shown outside any group. */
	private ungroupedOriginal(tag: string): string | null {
		const namespace = namespaceOf(tag);
		const sources = this.movedFrom(namespace);
		if (sources.length === 0) return tag;
		if (sources.length > 1 || this.plainNamespaces.has(namespace)) return null;
		return sources[0] + tag.slice(namespace.length);
	}

	/** Where a tag written in a note is shown in the tree (lower-case), or undefined when it is hidden. */
	shownTag(tag: string): string | undefined {
		const original = normalizeTag(tag);
		const moved = this.movedTagOf(original);
		const shown = moved ? withoutParent(original, moved) : original;
		const group = this.groupOf.get(namespaceOf(shown));
		const grouped = group === undefined ? shown : `${group}/${shown}`;
		return this.isHidden(original, shown, moved) || this.isHiddenGroup(grouped) ? undefined : grouped;
	}

	/**
	 * Where each of `sources` is shown in the tree (lower-case), for settings that point at folders.
	 * Hidden tags are dropped, and tags that end up in the same folder are kept once, the first one.
	 * Not for `hiddenFolders` and `topLevelFolders`: those shape the mapping instead of following it.
	 */
	shownTags(sources: readonly string[]): string[] {
		const shown: string[] = [];
		for (const source of sources) {
			const tag = this.shownTag(source);
			if (tag !== undefined && !shown.includes(tag)) shown.push(tag);
		}
		return shown;
	}

	/**
	 * The entries of a folder setting, as written in notes, that end up at any of `shown`, tags as
	 * shown in the tree. Several can, e.g. once a moved tag merges with a plain one.
	 */
	entriesFor(entries: readonly string[], shown: readonly string[]): string[] {
		return entries.filter((entry) => {
			const tag = this.shownTag(entry);
			return tag !== undefined && shown.includes(tag);
		});
	}

	/** The sub-tags moved into the top-level folder `namespace`. */
	movedFrom(namespace: string): readonly string[] {
		return this.movedByName.get(namespace) ?? [];
	}

	/** True for a top-level folder that sub-tags were moved into. Such a folder is never offered as a filter. */
	isMoved(namespace: string): boolean {
		return this.movedByName.has(namespace);
	}

	/**
	 * The tags offered as filter-only: top-level ones, apart from folders that sub-tags were moved into
	 * and folders in a group, which would leave the group.
	 */
	filterOnlyChoices(tags: readonly string[]): string[] {
		return tags.filter((tag) => !tag.includes('/') && !this.isMoved(tag) && !this.groupOf.has(tag));
	}

	/** The tags offered for hiding: these, the folders sub-tags were moved into by the name they get, and groups. Sorted. */
	hiddenChoices(tags: readonly string[]): string[] {
		return [...new Set([...tags, ...this.movedByName.keys(), ...this.groupNames.keys()])].sort();
	}

	/**
	 * Reads the groups: each member under the name its folder is shown with, in the first group that
	 * has it. A group never shares its name with a folder: a tag the notes use at the top, a moved
	 * folder, a filter-only tag or a folder in a group. Such a group is left out until it is renamed,
	 * because a group that merged with a folder would stand for no tag in every setting below it.
	 * A member is a top-level tag, or a sub-tag while it is moved to the top level; a sub-tag moved
	 * back counts for nothing, or it would bring its whole parent along. A filter-only member stays
	 * where it is, and a group without members is no group.
	 */
	private addGroups(groups: readonly FolderGroup[], filterOnly: readonly string[]): void {
		if (groups.length === 0) return;
		const taken = this.topLevelNames();
		for (const group of groups) {
			const key = normalizeTag(group.name);
			if (key === '' || key.includes('/') || this.groupNames.has(key) || this.groupOf.has(key)) continue;
			if (taken.has(key) || filterOnly.includes(key)) continue;
			let members = 0;
			for (const member of group.tags) {
				const original = normalizeTag(member);
				if (original.includes('/') && !this.moved.includes(original)) continue;
				const name = original.includes('/') ? lastSegment(original) : original;
				if (name === key || filterOnly.includes(name) || this.groupOf.has(name) || this.groupNames.has(name)) continue;
				this.groupOf.set(name, key);
				this.memberEntry.set(name, original);
				members++;
			}
			if (members > 0) this.groupNames.set(key, group.name.trim());
		}
	}

	/**
	 * The names a group can't have: the top-level names the notes give folders, moved sub-tags by the
	 * name they get, and every namespace written in notes, so `project` is taken while
	 * `project/website` is moved away from it. That keeps a stored `group/...` entry from ever being
	 * a tag as written, which renaming and removing a group rely on (`core/groups.ts`).
	 *
	 * Read off each distinct tag once: a vault has far fewer tags than tag uses.
	 */
	private topLevelNames(): Set<string> {
		if (this.namesCache) return this.namesCache;
		const distinct = new Set<string>();
		for (const note of this.notes) for (const tag of note.tags) distinct.add(tag);
		const names = new Set<string>(this.movedByName.keys());
		for (const tag of distinct) {
			const original = tag.toLowerCase();
			const moved = this.movedTagOf(original);
			names.add(namespaceOf(original));
			if (moved) names.add(namespaceOf(withoutParent(original, moved)));
		}
		this.namesCache = names;
		return names;
	}

	private map(noteTags: string[]): { shown: string[]; lower: string[] } {
		const shown: string[] = [];
		const lower: string[] = [];
		// A note in an exclusive folder shows up there alone, so its other tags are dropped.
		const exclusiveOnly =
			this.exclusive.length > 0 &&
			noteTags.some((tag) => {
				const shownTag = this.shownTag(tag);
				return shownTag !== undefined && this.isExclusive(shownTag);
			});
		for (const tag of noteTags) {
			const original = tag.toLowerCase();
			const moved = this.movedTagOf(original);
			const ungrouped = moved ? withoutParent(tag, moved) : tag;
			const ungroupedLower = moved ? withoutParent(original, moved) : original;
			if (this.isHidden(original, ungroupedLower, moved)) continue;
			// A folder in a group gets the group as its parent, after moving and before the rest.
			const group = this.groupOf.size === 0 ? undefined : this.groupOf.get(namespaceOf(ungroupedLower));
			const effective = group === undefined ? ungrouped : `${this.groupNames.get(group) ?? group}/${ungrouped}`;
			const effectiveLower = group === undefined ? ungroupedLower : `${group}/${ungroupedLower}`;
			if (group !== undefined && this.isHiddenGroup(effectiveLower)) continue;
			if (exclusiveOnly && !this.isExclusive(effectiveLower)) continue;
			if (!moved) this.plainNamespaces.add(namespaceOf(original));
			// Two tags can end up the same, e.g. `foo/bar` moved next to a plain `bar`; keep the first.
			if (lower.includes(effectiveLower)) continue;
			shown.push(effective);
			lower.push(effectiveLower);
		}
		return { shown, lower };
	}

	/**
	 * A tag is hidden when a hidden folder covers where it is shown, or where it came from. Hiding the
	 * parent of a moved tag does not hide it: it no longer lives there.
	 */
	private isHidden(original: string, effective: string, moved: string | undefined): boolean {
		return this.options.hiddenFolders.some(
			(hidden) =>
				isTagOrChild(effective, hidden) || (isTagOrChild(original, hidden) && !moved?.startsWith(hidden + '/')),
		);
	}

	/** Whether a tag shown in a group is hidden by hiding the group, or the member by its name in the group. */
	private isHiddenGroup(shown: string): boolean {
		if (!this.groupNames.has(namespaceOf(shown))) return false;
		return this.options.hiddenFolders.some((hidden) => isTagOrChild(shown, hidden));
	}

	/** Whether a tag as shown in the tree is in an exclusive folder. */
	private isExclusive(shownTag: string): boolean {
		return this.exclusive.some((tag) => isTagOrChild(shownTag, tag));
	}

	private movedTagOf(lowerTag: string): string | undefined {
		return this.moved.find((tag) => isTagOrChild(lowerTag, tag));
	}
}

/** Rewrites a tag below the moved sub-tag `moved` as if it had no parent: `foo/bar/x` becomes `bar/x`. */
function withoutParent(tag: string, moved: string): string {
	return tag
		.split('/')
		.slice(moved.split('/').length - 1)
		.join('/');
}

/** Adds `value` to the list under `key`, unless it was the last one added. */
export function addOnce<K, V>(map: Map<K, V[]>, key: K, value: V): void {
	const list = map.get(key);
	if (!list) map.set(key, [value]);
	else if (list[list.length - 1] !== value) list.push(value);
}
