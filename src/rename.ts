import { type App, Notice, normalizePath, type TFile } from 'obsidian';
import { fileNameFor, renameHeading } from './core/tags';
import { type FileEdit, type MovedFile, type UndoStep, undoStep } from './undo';

/**
 * Gives a note a new title. The first-level heading is the title as written, as the Linter plugin
 * sees it: it changes when it or the `title` property showed the old title, and a `title` property
 * that showed it follows. The file is renamed only when it was named after the old title, so file
 * names that are ids, such as citekeys, stay. Returns what changed, for undo.
 */
export async function renameNote(app: App, file: TFile, oldTitle: string, title: string): Promise<UndoStep> {
	const cache = app.metadataCache.getFileCache(file);
	const heading = cache?.headings?.find((h) => h.level === 1);
	const property: unknown = cache?.frontmatter?.title;
	const propertyMatches = typeof property === 'string' && property.trim() === oldTitle;
	const edits: FileEdit[] = [];
	const moved: MovedFile[] = [];
	const step = () => undoStep(`Renamed "${oldTitle}" to "${title}"`, { edits, moved });
	try {
		const before = await app.vault.read(file);
		if (heading && (heading.heading === oldTitle || propertyMatches)) {
			const { start, end } = heading.position;
			await app.vault.process(file, (content) =>
				renameHeading(content, start.offset, end.offset, heading.heading, title),
			);
		}
		if (propertyMatches) {
			await app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
				frontmatter.title = title;
			});
		}
		const after = await app.vault.read(file);
		if (after !== before) edits.push({ path: file.path, before, after });
		const name = fileNameFor(title);
		if (file.basename !== fileNameFor(oldTitle) || name === '' || name === file.basename) return step();
		const folder = file.parent?.isRoot() === false ? `${file.parent.path}/` : '';
		const path = normalizePath(`${folder}${name}.${file.extension}`);
		if (app.vault.getAbstractFileByPath(path)) new Notice(`The note kept its file name, because there's already a file called "${name}" next to it.`);
		else {
			const from = file.path;
			await app.fileManager.renameFile(file, path);
			moved.push({ from, to: file.path });
		}
	} catch (error) {
		new Notice(`Couldn't rename the note: ${error instanceof Error ? error.message : String(error)}`);
	}
	return step();
}
