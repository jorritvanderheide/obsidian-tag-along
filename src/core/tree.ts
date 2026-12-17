import { compareFolders, compareNotes, type FolderSort, type NoteSort } from './sort';
import { addOnce, TagMap, type TagMapOptions } from './tag-map';
import { isTagOrChild, lastSegment, namespaceOf, type NoteEntry } from './tags';

export interface TreeOptions extends TagMapOptions {
	/** Merge a folder with its only sub-folder when the folder has no notes of its own. */
	compactFolders: boolean;
	/** Offer folders that narrow a folder's notes down by another namespace. */
	filterFolders: boolean;
	/** Top-level tags that get no folder of their own and only show up as filter folders. */
	filterOnlyFolders: string[];
	/** Folders that list every note below them instead of showing sub-folders. */
	flatFolders: string[];
	/** Show notes without tags at the top level. */
	showUntagged: boolean;
	/** Folders ordered by hand, shown before the ones left to the sort order. */
	folderOrder: string[];
	/** Folders ordered by hand, shown after the ones left to the sort order. */
	folderOrderEnd: string[];
	noteSort: NoteSort;
	folderSort: FolderSort;
}

export interface FolderNode {
	/** `folder` is a tag folder; `filter` narrows the parent's notes by another namespace. */
	kind: 'folder' | 'filter';
	/** Stable identifier, unique within the tree. Used to remember expanded folders. */
	key: string;
	/** Tags merged into this node, outermost first. Longer than one when compacted. */
	chain: string[];
	label: string;
	/** Every note below this node. */
	notes: NoteEntry[];
	/** Namespaces already visited on the way here; not offered again as filters. */
	namespaces: string[];
	/** True for folders directly at the top of the tree. */
	isTopLevel: boolean;
	/** True when the folder lists every note below it instead of showing sub-folders. */
	isFlat: boolean;
	/** True when the folder is kept last, after the ones that follow the sort order. */
	isPinned: boolean;
	parent: FolderNode | undefined;
}

export interface Children {
	folders: FolderNode[];
	notes: NoteEntry[];
	filters: FolderNode[];
}

interface Group {
	tag: string;
	notes: NoteEntry[];
}

interface Groups {
	folders: Group[];
	notes: NoteEntry[];
}

// Tags never contain line breaks, so this cannot collide with a tag.
const KEY_SEPARATOR = '\n';

/** True when the folder with key `key` is somewhere inside the folder with key `ancestorKey`. */
export function isInsideFolder(key: string, ancestorKey: string): boolean {
	return key.startsWith(ancestorKey + KEY_SEPARATOR);
}


/**
 * Builds the tag tree lazily: a folder's children are computed the first time they are requested.
 * Create a new instance whenever the notes or options change.
 */
export class TagTree {
	/** How notes' tags are rewritten for the tree: moved and hidden folders. */
	readonly tags: TagMap;
	/** How each folder's notes split up, computed when the folder is created. */
	private readonly groups = new WeakMap<FolderNode, Groups>();
	private readonly childCache = new WeakMap<FolderNode, Children>();
	private rootCache: Children | undefined;
	/** Display names of folders, worked out when a folder is first shown. */
	private readonly labels = new Map<string, string>();
	/** Where each folder ordered by hand goes among its siblings, by tag. */
	private readonly orderRank = new Map<string, number>();
	/** The rank of the folders left to the sort order: after the ones kept first, before the ones kept last. */
	private readonly flowRank: number;
	/** The folders that list every note below them, as their tags are shown in the tree. */
	private readonly flat: Set<string>;
	/** The folders kept last, as their tags are shown in the tree. */
	private readonly pinned: Set<string>;
	/** The top-level tags left out of the top of the tree, offered only as filters. */
	private readonly filterOnly: Set<string>;

	// An index of the whole tree, built once, so opening a folder is a lookup instead of a scan.
	/** Notes with this tag or a tag below it. */
	private readonly notesUnder = new Map<string, NoteEntry[]>();
	/** The direct sub-folders of each tag. */
	private readonly subfolders = new Map<string, Set<string>>();
	/** Notes for which this is the deepest tag in its branch; they are listed directly in the folder. */
	private readonly notesDirectlyIn = new Map<string, NoteEntry[]>();

	constructor(
		private readonly notes: NoteEntry[],
		private readonly options: TreeOptions,
	) {
		this.tags = new TagMap(notes, options);
		const order = this.tags.shownTags(options.folderOrder);
		order.forEach((tag, index) => this.orderRank.set(tag, index));
		this.flowRank = order.length;
		const last = this.tags.shownTags(options.folderOrderEnd);
		last.forEach((tag, index) => this.orderRank.set(tag, this.flowRank + 1 + index));
		this.pinned = new Set(last);
		this.flat = new Set(this.tags.shownTags(options.flatFolders));
		this.filterOnly = new Set(options.filterOnlyFolders);
		for (const note of notes) this.addToIndex(note, this.tags.lowerTagsOf(note));
	}

	/**
	 * The tags a folder stands for, deepest first, as written in notes (so `bar` moved from `foo/bar`
	 * gives `foo/bar`). Falls back to the shown tag when a folder merges several sources.
	 */
	sourceTags(node: FolderNode): string[] {
		return [...node.chain].reverse().map((tag) => this.tags.originalTag(tag) ?? tag);
	}

	/**
	 * The tag a folder stands for at its own level, as written in notes: the outermost one of a
	 * compacted chain, so a folder keeps its place when compact folders are turned off. Folder order
	 * and pinning go by it, where icons and flat folders go by the deepest tag, from `sourceTags`.
	 */
	levelTag(node: FolderNode): string {
		const tag = node.chain[0] ?? '';
		return this.tags.originalTag(tag) ?? tag;
	}

	/**
	 * The tags that lead to a folder, one per namespace and as written in notes, from the top down.
	 * A folder inside a filter folder gives e.g. `source/book` and `status/active`.
	 */
	pathTags(node: FolderNode): string[] {
		const byNamespace = new Map<string, string>();
		for (let current: FolderNode | undefined = node; current; current = current.parent) {
			const tag = current.chain[current.chain.length - 1];
			// A group is no tag of any note, so it leads to none.
			if (current.kind !== 'folder' || tag === undefined || this.tags.isGroup(tag)) continue;
			const namespace = this.tags.filterKeyOf(tag);
			if (!byNamespace.has(namespace)) byNamespace.set(namespace, this.writtenTag(tag, current.notes));
		}
		return [...byNamespace.values()].reverse();
	}

	/**
	 * The entries of folder order or pinning that put this folder where it is, as stored. They go by
	 * the tag at the folder's own level, and can differ from `levelTag`, e.g. `foo/bar` for a moved
	 * tag that merged with a plain `bar` later.
	 */
	levelEntries(node: FolderNode, entries: readonly string[]): string[] {
		return this.tags.entriesFor(entries, node.chain.slice(0, 1));
	}

	/** The entries of flat folders that make this folder flat, as stored. Compacting stops at a flat folder, so that is its deepest tag. */
	flatEntries(node: FolderNode, entries: readonly string[]): string[] {
		return this.tags.entriesFor(entries, node.chain.slice(-1));
	}

	/** The entries of exclusive folders that make this folder exclusive, as stored. A compacted folder can be through any tag in its chain. */
	exclusiveEntries(node: FolderNode, entries: readonly string[]): string[] {
		return this.tags.entriesFor(entries, node.chain);
	}

	/** Flat folders after this folder is flattened, or shown with its sub-folders again when it is flat. */
	toggleFlat(node: FolderNode, s: Pick<TreeOptions, 'flatFolders'>): Pick<TreeOptions, 'flatFolders'> {
		const { flatFolders } = s;
		return {
			flatFolders: node.isFlat
				? without(flatFolders, this.flatEntries(node, flatFolders))
				: [...flatFolders, ...this.sourceTags(node).slice(0, 1)],
		};
	}

	/** Folder order and pinned folders after this folder is pinned to the bottom, or unpinned. Either way, it leaves the folder order. */
	togglePin(
		node: FolderNode,
		s: Pick<TreeOptions, 'folderOrder' | 'folderOrderEnd'>,
	): Pick<TreeOptions, 'folderOrder' | 'folderOrderEnd'> {
		const { folderOrderEnd } = s;
		return {
			...this.followSortOrder(node, s),
			folderOrderEnd: node.isPinned
				? without(folderOrderEnd, this.levelEntries(node, folderOrderEnd))
				: [...folderOrderEnd, this.levelTag(node)],
		};
	}

	/** Folder order without this folder, so it follows the sort order again. */
	followSortOrder(node: FolderNode, s: Pick<TreeOptions, 'folderOrder'>): Pick<TreeOptions, 'folderOrder'> {
		return { folderOrder: without(s.folderOrder, this.levelEntries(node, s.folderOrder)) };
	}

	/** Exclusive folders after this folder keeps its notes to itself, or lets them go again when it does. */
	toggleExclusive(node: FolderNode, s: Pick<TreeOptions, 'exclusiveFolders'>): Pick<TreeOptions, 'exclusiveFolders'> {
		const current = this.exclusiveEntries(node, s.exclusiveFolders);
		return {
			exclusiveFolders:
				current.length > 0 ? without(s.exclusiveFolders, current) : [...s.exclusiveFolders, this.levelTag(node)],
		};
	}

	/** True when a folder can be flattened, or shown with sub-folders again: one without sub-folders has nothing to flatten. */
	canToggleFlat(node: FolderNode): boolean {
		return node.isFlat || this.children(node).folders.length > 0;
	}

	/**
	 * The sub-tags moved into a top-level folder, which moving it back takes out of the settings. A
	 * folder in a group is top-level too, only shown inside the group.
	 */
	movedInto(node: FolderNode): readonly string[] {
		const member = node.chain.find((tag) => this.tags.isGroupMember(tag));
		if (member !== undefined) return this.tags.movedFrom(lastSegment(member));
		return node.isTopLevel ? this.tags.movedFrom(node.chain[0] ?? '') : [];
	}

	/**
	 * The tag that moves a sub-folder to the top level, with its own sub-tags, under its last name.
	 * Undefined for a top-level folder, and for one that merges several tags.
	 */
	movableTag(node: FolderNode): string | undefined {
		// A group's member is top-level already, only shown inside the group.
		if (node.isTopLevel || this.tags.isGroupMember(node.chain[node.chain.length - 1] ?? '')) return undefined;
		return this.tags.originalTag(node.chain[node.chain.length - 1] ?? '') || undefined;
	}

	/** True for a top-level folder that can show up only as a filter. Folders moved to the top level are never filters. */
	canBeFilterOnly(node: FolderNode): boolean {
		const tag = node.chain[0] ?? '';
		return node.isTopLevel && !this.tags.isMoved(tag) && !this.tags.isGroup(tag);
	}

	/** True for a group folder. */
	isGroup(node: FolderNode): boolean {
		return node.isTopLevel && this.tags.isGroup(node.chain[0] ?? '');
	}

	/** The entry that makes a folder a member of a group, as stored, or undefined when it isn't one. */
	groupMemberTag(node: FolderNode): string | undefined {
		const tag = node.chain.find((t) => this.tags.isGroupMember(t));
		return tag === undefined ? undefined : this.tags.memberTag(tag);
	}

	/** The tag a top-level folder can join a group by, as written in notes, or undefined for a group. */
	groupableTag(node: FolderNode): string | undefined {
		if (!node.isTopLevel || this.isGroup(node)) return undefined;
		return this.levelTag(node);
	}

	/** The folders to open to reach the folder of `tag` (as written in a note), or undefined when it is not shown. */
	pathToTag(tag: string): FolderNode[] | undefined {
		const shown = this.tags.shownTag(tag);
		return shown === undefined ? undefined : this.pathToShownTag(shown);
	}

	/**
	 * The folders to open to reach a note: the folder of its deepest tag in the first top-level folder
	 * that holds it, or none for a note listed at the top. Undefined when the note is not in the tree.
	 */
	pathToNote(path: string): FolderNode[] | undefined {
		const note = this.notes.find((n) => n.path === path);
		if (!note) return undefined;
		const tags = this.tagsOf(note);
		for (const folder of this.root().folders) {
			const namespace = folder.chain[0] ?? '';
			const deepest = tags.find((tag) => isTagOrChild(tag, namespace) && !tags.some((other) => other.startsWith(tag + '/')));
			if (deepest) return this.pathToShownTag(deepest);
		}
		return this.root().notes.includes(note) ? [] : undefined;
	}

	private pathToShownTag(tag: string): FolderNode[] | undefined {
		const path: FolderNode[] = [];
		let folders = this.root().folders;
		for (;;) {
			const node = folders.find((n) => isTagOrChild(tag, n.chain[0] ?? ''));
			if (!node) return undefined;
			path.push(node);
			// A compacted folder may stand for the tag somewhere in its chain; a flat folder lists its notes.
			if (node.chain.includes(tag) || node.isFlat) return path;
			folders = this.children(node).folders;
		}
	}

	/** A shown tag as written in the notes it came from, e.g. `Foo/Bar` for the moved `bar`. */
	private writtenTag(tag: string, notes: NoteEntry[]): string {
		const original = this.tags.originalTag(tag) ?? tag;
		return spelling(original, notes[0]?.tags ?? []) ?? original;
	}

	root(): Children {
		this.rootCache ??= this.computeRoot();
		return this.rootCache;
	}

	private computeRoot(): Children {
		// A note with only filter-only tags has no folder to be in, so it counts as untagged.
		const untagged = this.notes.filter((note) =>
			this.tagsOf(note).every((tag) => this.filterOnly.has(namespaceOf(tag))),
		);
		const folders = [...this.notesUnder]
			.filter(([tag]) => !tag.includes('/') && !this.filterOnly.has(tag))
			.map(([namespace, notes]) => this.createNode('folder', namespace, notes, [namespace], undefined));
		return {
			folders: this.orderByHand(this.sortFolders(folders)),
			notes: this.options.showUntagged ? this.sortNotes(untagged) : [],
			filters: [],
		};
	}

	children(node: FolderNode): Children {
		const cached = this.childCache.get(node);
		if (cached) return cached;
		const groups = this.groups.get(node) ?? { folders: [], notes: [] };
		const children: Children = {
			folders: this.orderByHand(
				this.sortFolders(
					groups.folders.map((group) =>
						this.createNode('folder', group.tag, group.notes, this.withNamespace(node.namespaces, group.tag), node),
					),
				),
			),
			notes: this.sortNotes(groups.notes),
			// Filter folders are only worked out when their parent is opened.
			filters: this.sortFolders(
				(this.options.filterFolders ? this.filterGroups(groups.notes, node.namespaces) : []).map((group) =>
					this.createNode('filter', group.tag, group.notes, [...node.namespaces, group.tag], node),
				),
			),
		};
		this.childCache.set(node, children);
		return children;
	}

	private createNode(
		kind: FolderNode['kind'],
		tag: string,
		notes: NoteEntry[],
		namespaces: string[],
		parent: FolderNode | undefined,
	): FolderNode {
		const chain = [tag];
		// Filter folders exist to split notes up by tag: they are never flattened, and the sort order
		// alone decides where they go.
		const isTagFolder = kind === 'folder';
		let isFlat = isTagFolder && this.flat.has(tag);
		let groups: Groups = isFlat ? { folders: [], notes } : this.group(tag, notes);
		// A flat folder has no sub-folder to merge with, so compacting stops there.
		while (this.options.compactFolders && !isFlat) {
			const only = groups.folders[0];
			if (groups.folders.length !== 1 || groups.notes.length > 0 || !only) break;
			chain.push(only.tag);
			isFlat = isTagFolder && this.flat.has(only.tag);
			groups = isFlat ? { folders: [], notes: only.notes } : this.group(only.tag, only.notes);
		}
		const node: FolderNode = {
			kind,
			key: (parent?.key ?? '') + KEY_SEPARATOR + (kind === 'filter' ? '~' : '') + tag,
			chain,
			label: chain.map((t) => this.labelOf(t)).join('/'),
			notes,
			namespaces,
			isTopLevel: parent === undefined,
			isFlat,
			isPinned: isTagFolder && this.pinned.has(tag),
			parent,
		};
		this.groups.set(node, groups);
		return node;
	}

	private addToIndex(note: NoteEntry, tags: string[]): void {
		for (const tag of tags) {
			let parent = '';
			let end = tag.indexOf('/');
			for (;;) {
				const level = end === -1 ? tag : tag.slice(0, end);
				const list = this.notesUnder.get(level);
				if (list) {
					if (list[list.length - 1] !== note) list.push(note);
				} else {
					// A tag seen for the first time: link it to its parent folder.
					this.notesUnder.set(level, [note]);
					if (parent !== '') {
						const children = this.subfolders.get(parent);
						if (children) children.add(level);
						else this.subfolders.set(parent, new Set([level]));
					}
				}
				if (end === -1) break;
				parent = level;
				end = tag.indexOf('/', end + 1);
			}
			const below = tag + '/';
			if (!tags.some((other) => other.startsWith(below))) addOnce(this.notesDirectlyIn, tag, note);
		}
	}

	/** Splits the notes of `tag` into sub-folders and notes shown directly. */
	private group(tag: string, notes: NoteEntry[]): Groups {
		// Outside filter folders a folder holds exactly the notes under its tag, so the index answers it.
		if (notes === this.notesUnder.get(tag)) {
			return {
				folders: [...(this.subfolders.get(tag) ?? [])].map((child) => ({
					tag: child,
					notes: this.notesUnder.get(child) ?? [],
				})),
				notes: this.notesDirectlyIn.get(tag) ?? [],
			};
		}
		const prefix = tag + '/';
		const folders = new Map<string, NoteEntry[]>();
		const direct: NoteEntry[] = [];

		// Hot path: runs for every note of every folder that is shown, so it avoids allocations.
		for (const note of notes) {
			let inFolder = false;
			for (const noteTag of this.tagsOf(note)) {
				if (!noteTag.startsWith(prefix)) continue;
				const end = noteTag.indexOf('/', prefix.length);
				const child = end === -1 ? noteTag : noteTag.slice(0, end);
				let list = folders.get(child);
				if (!list) folders.set(child, (list = []));
				// A note can reach the same sub-folder through several tags; add it once.
				if (list[list.length - 1] !== note) list.push(note);
				inFolder = true;
			}
			if (!inFolder) direct.push(note);
		}

		return {
			folders: [...folders].map(([child, list]) => ({ tag: child, notes: list })),
			notes: direct,
		};
	}

	/**
	 * Groups `notes` by the namespaces not visited yet. Filters narrow down the notes shown
	 * directly in a folder; sub-folders already split up the rest. A filter is only offered when it
	 * leaves a real choice: it keeps at least two notes, and some tag in it is missing from a note.
	 */
	private filterGroups(notes: NoteEntry[], namespaces: string[]): Group[] {
		if (notes.length < 2) return [];
		const filters = new Map<string, { notes: NoteEntry[]; tagCounts: Map<string, number> }>();
		for (const note of notes) {
			for (const noteTag of this.tagsOf(note)) {
				const namespace = this.tags.filterKeyOf(noteTag);
				// A group's key is `group/member`; the member is what may have been moved.
				const member = namespace.includes('/') ? lastSegment(namespace) : namespace;
				if (namespaces.includes(namespace) || this.tags.isMoved(member)) continue;
				let filter = filters.get(namespace);
				if (!filter) filters.set(namespace, (filter = { notes: [], tagCounts: new Map() }));
				filter.tagCounts.set(noteTag, (filter.tagCounts.get(noteTag) ?? 0) + 1);
				// A note can have several tags in one namespace; count the note once.
				if (filter.notes[filter.notes.length - 1] !== note) filter.notes.push(note);
			}
		}
		return [...filters]
			.filter(([, f]) => f.notes.length > 1 && [...f.tagCounts.values()].some((count) => count < notes.length))
			.map(([namespace, f]) => ({ tag: namespace, notes: f.notes }));
	}

	/**
	 * The namespaces visited once inside `tag`: for a folder in a group that is the group and the
	 * member, which its parent, the group, didn't add yet. Any other folder adds nothing new.
	 */
	private withNamespace(namespaces: string[], tag: string): string[] {
		const key = this.tags.filterKeyOf(tag);
		return namespaces.includes(key) ? namespaces : [...namespaces, key];
	}

	private tagsOf(note: NoteEntry): string[] {
		return this.tags.lowerTagsOf(note);
	}

	/** The last level of `tag`, spelled as in the first note that has it. */
	private labelOf(tag: string): string {
		let label = this.labels.get(tag);
		if (label === undefined) {
			label = this.spellingOf(tag);
			this.labels.set(tag, label);
		}
		return label;
	}

	private spellingOf(tag: string): string {
		const note = this.notesUnder.get(tag)?.[0];
		return lastSegment((note && spelling(tag, this.tags.tagsOf(note), this.tags.lowerTagsOf(note))) ?? tag);
	}

	/**
	 * Moves the folders ordered by hand to the front and the ones kept last to the back, in that
	 * order. The sort is stable, so the rest keep the order the sort put them in, in between.
	 * Filter folders always follow the sort order.
	 */
	private orderByHand(folders: FolderNode[]): FolderNode[] {
		const rank = (node: FolderNode) => this.orderRank.get(node.chain[0] ?? '') ?? this.flowRank;
		return folders.sort((a, b) => rank(a) - rank(b));
	}

	private sortFolders(folders: FolderNode[]): FolderNode[] {
		return folders
			.map((node) => ({ node, label: node.label, count: node.notes.length, mtime: newestMtime(node.notes) }))
			.sort(compareFolders(this.options.folderSort))
			.map((entry) => entry.node);
	}

	private sortNotes(notes: NoteEntry[]): NoteEntry[] {
		return [...notes].sort(compareNotes(this.options.noteSort));
	}
}

/**
 * `tag` (lower-case) as spelled in `written`, a note's tags: the first that is it or a tag below it.
 * Pass `lower`, the same tags lower-cased, when they are at hand. Lower-casing can change the length
 * of some characters; such a spelling is passed over.
 */
function spelling(tag: string, written: readonly string[], lower?: readonly string[]): string | undefined {
	for (let i = 0; i < written.length; i++) {
		const spelled = written[i] ?? '';
		const lowered = lower?.[i] ?? spelled.toLowerCase();
		if (lowered.length === spelled.length && isTagOrChild(lowered, tag)) return spelled.slice(0, tag.length);
	}
	return undefined;
}

/** `list` without `entries`. */
function without(list: readonly string[], entries: readonly string[]): string[] {
	return list.filter((entry) => !entries.includes(entry));
}

/** The modified time of the most recently modified note. */
function newestMtime(notes: NoteEntry[]): number {
	let newest = 0;
	for (const note of notes) if (note.mtime > newest) newest = note.mtime;
	return newest;
}
