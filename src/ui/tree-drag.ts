import { type App, Platform, type TFile } from 'obsidian';
import { isSamePlace } from '../core/reorder';
import type { FolderNode } from '../core/tree';
import type { NoteItem } from './tree-input';
import type { FolderRow, TreeRenderer } from './tree-renderer';

export interface TreeDragHost {
	readonly app: App;
	renderer(): TreeRenderer;
	/** The notes a dragged note row takes along, with the folders they come from. */
	itemsAt(noteEl: HTMLElement): NoteItem[];
	/** The folders at the level of `node`, in the order they are shown. */
	siblings(node: FolderNode): FolderNode[];
	reorder(dragged: FolderNode, target: FolderNode, before: boolean): void;
	/** Where notes dropped at `target` go: a folder, the top of the tree, or nowhere. */
	noteTarget(target: EventTarget | null): NoteTarget;
	/** What dropping notes into `target` does, in a few words for the drag ghost; null is the top of the tree. */
	describeDrop(target: FolderNode | null, copy: boolean): string;
	dropNotes(items: NoteItem[], target: FolderNode | null, copy: boolean): void;
}

/** A tag folder that takes notes, the top of the tree (which takes them out of their folder), or nowhere. */
export type NoteTarget = FolderRow | 'root' | undefined;

/** What a drop handler tells Obsidian's drag manager: the hint on the drag ghost, and what to highlight. */
interface DropResult {
	action: string;
	dropEffect: 'move' | 'copy';
	hoverEl: HTMLElement;
	hoverClass: string;
}

interface DropTarget {
	row: FolderRow;
	/** True when the dragged folder goes above the target, false when it goes below it. */
	before: boolean;
}

/** What the core file explorer drags files with. Obsidian doesn't document it. */
interface DragManager {
	dragFile(evt: DragEvent, file: TFile): unknown;
	dragFiles(evt: DragEvent, files: TFile[]): unknown;
	onDragStart(evt: DragEvent, data: unknown): void;
	/**
	 * Calls `handler` on dragover (`over` true) and drop (`over` false) of a drag it started. The
	 * core file explorer takes drops this way; Obsidian 1.15 does, at least.
	 */
	handleDrop(
		el: HTMLElement,
		handler: (evt: DragEvent, draggable: unknown, over: boolean) => DropResult | undefined,
		acceptOutside: boolean,
	): void;
}

const DROP_BEFORE = 'tag-along-drop-before';
const DROP_AFTER = 'tag-along-drop-after';

/**
 * Dragging a tag folder to change its order among its siblings, and dragging notes: into another
 * tag folder, which moves them there (or with Ctrl, Option on macOS, copies them), or out of the
 * tree, the way the core file explorer does. The view forwards its drag events.
 */
export class TreeDrag {
	private draggedKey: string | null = null;
	/** The notes being dragged from this tree, with the folders they come from. */
	private draggedNotes: NoteItem[] | null = null;
	/** The row the drop line is drawn on. */
	private indicatorEl: HTMLElement | null = null;

	constructor(private readonly host: TreeDragHost) {}

	onDragStart(evt: DragEvent): void {
		this.draggedNotes = null;
		const noteEl = this.host.renderer().noteRowAt(evt.target);
		if (noteEl) {
			const items = this.host.itemsAt(noteEl);
			this.draggedNotes = items;
			this.dragNotes(evt, items.map((item) => item.file));
			return;
		}
		const dragged = this.host.renderer().folderRowAt(evt.target);
		if (!dragged || dragged.node.kind !== 'folder') {
			evt.preventDefault();
			return;
		}
		this.draggedKey = dragged.node.key;
		if (evt.dataTransfer) {
			evt.dataTransfer.effectAllowed = 'move';
			evt.dataTransfer.setData('text/plain', dragged.node.label);
		}
	}

	onDragOver(evt: DragEvent): void {
		const target = this.dropTarget(evt);
		if (!target) {
			this.clearIndicator();
			return;
		}
		// Only a row that takes the drop shows a drop cursor and gets a drop event.
		evt.preventDefault();
		if (evt.dataTransfer) evt.dataTransfer.dropEffect = 'move';
		this.showIndicator(target);
	}

	onDrop(evt: DragEvent): void {
		const target = this.dropTarget(evt);
		const dragged = this.draggedRow();
		// The tree is redrawn right after this, so clean up before it is gone. Dragged notes are
		// dropped through the drag manager, which hears of the drop after this.
		this.draggedKey = null;
		this.clearIndicator();
		if (!target || !dragged) return;
		evt.preventDefault();
		this.host.reorder(dragged.node, target.row.node, target.before);
	}

	onDragEnd(): void {
		this.draggedKey = null;
		this.draggedNotes = null;
		this.clearIndicator();
	}

	/**
	 * Lets notes dragged from this tree be dropped on its folders, through Obsidian's drag manager,
	 * which then shows what the drop does on the drag ghost and highlights the folder.
	 */
	takeNoteDrops(el: HTMLElement): void {
		this.dragManager()?.handleDrop(
			el,
			(evt, _draggable, over) => {
				const items = this.draggedNotes;
				const place = items ? this.host.noteTarget(evt.target) : undefined;
				if (!items || !place) return undefined;
				const node = place === 'root' ? null : place.node;
				const copy = isCopy(evt);
				// Copying to the top of the tree adds no tag, and moving a note where it already is does nothing.
				if (copy && !node) return undefined;
				const moving = copy ? items : items.filter((item) => (item.source?.key ?? null) !== (node?.key ?? null));
				if (moving.length === 0) return undefined;
				if (!over) {
					this.draggedNotes = null;
					this.host.dropNotes(moving, node, copy);
				}
				return {
					action: this.host.describeDrop(node, copy),
					dropEffect: copy ? 'copy' : 'move',
					// Obsidian styles this class on a row itself, as in the core file explorer.
					hoverEl: place === 'root' ? el : place.selfEl,
					hoverClass: 'is-being-dragged-over',
				};
			},
			false,
		);
	}

	clearIndicator(): void {
		this.indicatorEl?.removeClasses([DROP_BEFORE, DROP_AFTER]);
		this.indicatorEl = null;
	}

	/** Hands the notes to Obsidian, so an editor or pane they're dropped on takes them as from the file explorer. */
	private dragNotes(evt: DragEvent, files: TFile[]): void {
		const dragManager = this.dragManager();
		const [first] = files;
		if (!dragManager || !first) {
			evt.preventDefault();
			return;
		}
		const data = files.length === 1 ? dragManager.dragFile(evt, first) : dragManager.dragFiles(evt, files);
		dragManager.onDragStart(evt, data);
	}

	private dragManager(): DragManager | undefined {
		return (this.host.app as App & { dragManager?: DragManager }).dragManager;
	}

	/** Where the dragged folder would land: another folder of the same level, above or below it. */
	private dropTarget(evt: DragEvent): DropTarget | undefined {
		const dragged = this.draggedRow();
		const row = this.host.renderer().folderRowAt(evt.target);
		if (!dragged || !row || row.node.kind !== 'folder') return undefined;
		if (row.node.key === dragged.node.key) return undefined;
		if (parentKey(row.node) !== parentKey(dragged.node)) return undefined;
		const { top, height } = row.selfEl.getBoundingClientRect();
		const before = evt.clientY < top + height / 2;
		// Dropping right next to where the folder already is would not move it, so it is not offered.
		const siblings = this.host.siblings(dragged.node).map((node) => node.key);
		if (isSamePlace(siblings, dragged.node.key, row.node.key, before)) return undefined;
		return { row, before };
	}

	private draggedRow(): FolderRow | undefined {
		return this.draggedKey === null ? undefined : this.host.renderer().folderRow(this.draggedKey);
	}

	private showIndicator(target: DropTarget): void {
		// The line goes around the whole folder, so below an open folder it lands under its contents.
		const el = target.row.itemEl;
		if (this.indicatorEl !== el) this.clearIndicator();
		this.indicatorEl = el;
		el.toggleClass(DROP_BEFORE, target.before);
		el.toggleClass(DROP_AFTER, !target.before);
	}
}

/** Ctrl, or Option on macOS, copies, as in the system's own file manager. */
function isCopy(evt: DragEvent): boolean {
	return Platform.isMacOS ? evt.altKey : evt.ctrlKey;
}

function parentKey(node: FolderNode): string {
	return node.parent?.key ?? '';
}
