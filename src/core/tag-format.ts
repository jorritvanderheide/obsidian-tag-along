import { applyToBody, applyToList, type InlineTag, type TagChange } from './retag';

/**
 * Where and how Tag Along writes the tags it adds to a note. The first is the default.
 * - `frontmatter-inline`: the `tags` property, as `tags: [a, b]`.
 * - `frontmatter-list`: the `tags` property, one `- a` per line.
 * - `body-inline`: a line of tags, `#a #b`, as the first line after the frontmatter.
 * - `body-list`: a bullet list of tags, `- #a`, starting on the first line after the frontmatter.
 */
export const TAG_FORMATS = ['frontmatter-inline', 'frontmatter-list', 'body-inline', 'body-list'] as const;
export type TagFormat = (typeof TAG_FORMATS)[number];

type PropertyStyle = 'inline' | 'list';

interface Lines {
	lines: string[];
	eol: string;
}

/** Where the frontmatter is: the lines between its `---` fences, and the first line after it. */
interface Frontmatter {
	/** Index of the closing `---`. */
	close: number;
	/** First line of the body. */
	body: number;
}

/** The `tags` property in the frontmatter: its lines, its tags without `#`, and how it is written. */
interface TagsProperty {
	start: number;
	end: number;
	tags: string[];
	style: PropertyStyle;
}

/** A block of tags at the top of the body: a tag line or a bullet list of tags. */
interface TagHeader {
	kind: 'inline' | 'list';
	start: number;
	end: number;
	tags: string[];
	bullet: string;
}

const TAG_LINE = /^#[^\s#]+(?:[ \t]+#[^\s#]+)*[ \t]*$/;
const TAG_ITEM = /^([-*+])[ \t]+#([^\s#]+)[ \t]*$/;
// Plain YAML words that read as something other than text.
const YAML_WORDS = /^(?:true|false|yes|no|on|off|null|~)$/i;
const YAML_NUMBER = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$|^0[xo]/i;

function split(content: string): Lines {
	return { lines: content.split(/\r?\n/), eol: content.includes('\r\n') ? '\r\n' : '\n' };
}

function join({ lines, eol }: Lines): string {
	return lines.join(eol);
}

function findFrontmatter(lines: string[]): Frontmatter | undefined {
	if (lines[0]?.trimEnd() !== '---') return undefined;
	for (let i = 1; i < lines.length; i++) {
		if (lines[i]?.trimEnd() === '---') return { close: i, body: i + 1 };
	}
	return undefined;
}

function stripHash(tag: string): string {
	return tag.startsWith('#') ? tag.slice(1) : tag;
}

function unquote(value: string): string {
	const text = value.trim();
	const quoted = /^(["'])(.*)\1$/.exec(text);
	return stripHash(quoted ? (quoted[2] ?? '') : text);
}

function findTagsProperty(lines: string[], frontmatter: Frontmatter): TagsProperty | undefined {
	for (let start = 1; start < frontmatter.close; start++) {
		const match = /^tags[ \t]*:(.*)$/.exec(lines[start] ?? '');
		if (!match) continue;
		let end = start + 1;
		// The value goes on while lines are indented or are items of a block list.
		while (end < frontmatter.close && /^(?:[ \t]+\S|-(?:[ \t]|$))/.test(lines[end] ?? '')) end++;
		const value = (match[1] ?? '').trim();
		const rest = lines.slice(start + 1, end);
		if (value.startsWith('[')) {
			const flow = [value, ...rest.map((line) => line.trim())].join(' ').replace(/^\[|\]$/g, '');
			return { start, end, tags: flow.split(',').map(unquote).filter((t) => t !== ''), style: 'inline' };
		}
		if (value !== '') {
			return { start, end, tags: value.split(/[,\s]+/).map(unquote).filter((t) => t !== ''), style: 'inline' };
		}
		const items = rest.map((line) => /^[ \t]*-[ \t]*(.*)$/.exec(line)?.[1]).filter((v): v is string => v !== undefined);
		return { start, end, tags: items.map(unquote).filter((t) => t !== ''), style: 'list' };
	}
	return undefined;
}

/** The tags in a note's `tags` property, without `#`, read from its text. */
export function readFrontmatterTags(content: string): string[] {
	const { lines } = split(content);
	const frontmatter = findFrontmatter(lines);
	return frontmatter ? (findTagsProperty(lines, frontmatter)?.tags ?? []) : [];
}

function yamlTag(tag: string): string {
	return YAML_WORDS.test(tag) || YAML_NUMBER.test(tag) ? `"${tag}"` : tag;
}

function propertyLines(tags: string[], style: PropertyStyle): string[] {
	if (style === 'inline' || tags.length === 0) return [`tags: [${tags.map(yamlTag).join(', ')}]`];
	return ['tags:', ...tags.map((tag) => `  - ${yamlTag(tag)}`)];
}

/**
 * Writes the change to the `tags` property. In a frontmatter format it adds the new tags and writes
 * the property in that format; otherwise it only swaps and removes, keeping the style it had.
 */
function changeProperty(content: string, change: TagChange, format: TagFormat): string {
	const text = split(content);
	const { lines } = text;
	const inFrontmatter = format === 'frontmatter-inline' || format === 'frontmatter-list';
	const add = inFrontmatter ? change.add : [];
	const frontmatter = findFrontmatter(lines);
	const property = frontmatter && findTagsProperty(lines, frontmatter);
	if (!property && add.length === 0) return content;
	const next = applyToList(property?.tags ?? [], { ...change, add });
	if (!next) return content;
	const style: PropertyStyle = format === 'frontmatter-inline' ? 'inline' : format === 'frontmatter-list' ? 'list' : (property?.style ?? 'inline');
	const written = propertyLines(next, style);
	if (property) lines.splice(property.start, property.end - property.start, ...written);
	else if (frontmatter) lines.splice(frontmatter.close, 0, ...written);
	else lines.unshift('---', ...written, '---');
	return join(text);
}

function firstFilledLine(lines: string[], from: number): number {
	let i = from;
	while (i < lines.length && lines[i]?.trim() === '') i++;
	return i;
}

/** The tag line or bullet list of tags that opens the body, if there is one. */
function findHeader(lines: string[], bodyStart: number): TagHeader | undefined {
	const start = firstFilledLine(lines, bodyStart);
	const first = lines[start] ?? '';
	if (TAG_LINE.test(first)) {
		return { kind: 'inline', start, end: start + 1, tags: first.trim().split(/[ \t]+/).map(stripHash), bullet: '-' };
	}
	const tags: string[] = [];
	let end = start;
	let bullet = '-';
	for (let match = TAG_ITEM.exec(lines[end] ?? ''); match; match = TAG_ITEM.exec(lines[end] ?? '')) {
		if (end === start) bullet = match[1] ?? '-';
		tags.push(match[2] ?? '');
		end++;
	}
	return tags.length > 0 ? { kind: 'list', start, end, tags, bullet } : undefined;
}

function headerLines(kind: 'inline' | 'list', tags: string[], bullet: string): string[] {
	if (tags.length === 0) return [];
	return kind === 'inline' ? [tags.map((tag) => `#${tag}`).join(' ')] : tags.map((tag) => `${bullet} #${tag}`);
}

/** Character range of lines `start` to `end` (exclusive) in `content`. */
function lineRange(content: string, start: number, end: number): [number, number] {
	let from = 0;
	for (let i = 0; i < start; i++) from = content.indexOf('\n', from) + 1;
	let to = from;
	for (let i = start; i < end; i++) {
		const next = content.indexOf('\n', to);
		to = next === -1 ? content.length : next + 1;
	}
	return [from, to];
}

/**
 * Takes removed tags out of the tag block at the top of the body, and, in a body format, adds the
 * new tags there: to a block of that kind, or in a new one on the first line after the frontmatter.
 */
function changeHeader(content: string, change: TagChange, format: TagFormat): string {
	const text = split(content);
	const { lines } = text;
	const bodyStart = findFrontmatter(lines)?.body ?? 0;
	const header = findHeader(lines, bodyStart);
	const kind = format === 'body-inline' ? 'inline' : format === 'body-list' ? 'list' : undefined;
	const add = kind ? change.add : [];
	const kept = header ? header.tags.filter((tag) => !change.remove.has(tag.toLowerCase())) : [];
	const removedAny = header !== undefined && kept.length !== header.tags.length;
	if (!removedAny && add.length === 0) return content;

	if (header && (removedAny || header.kind === kind)) {
		const tags = header.kind === kind ? [...kept, ...add] : kept;
		const replacement = headerLines(header.kind, tags, header.bullet);
		let end = header.end;
		// An emptied block takes the blank line after it along, so the body doesn't start with one.
		if (replacement.length === 0 && header.start === bodyStart && lines[end]?.trim() === '' && end < lines.length - 1) end++;
		lines.splice(header.start, end - header.start, ...replacement);
		if (header.kind === kind || !kind || add.length === 0) return join(text);
	}
	if (!kind || add.length === 0) return join(text);
	const block = headerLines(kind, add, '-');
	const next = lines[bodyStart];
	const separate = next !== undefined && next.trim() !== '' ? [''] : [];
	lines.splice(bodyStart, 0, ...block, ...separate);
	return join(text);
}

/**
 * A note's text after a change to its tags, written as `format` says. Tags written in the text are
 * swapped where they are; removed ones are deleted. The `tags` property is swapped, and rewritten in
 * the chosen style in a frontmatter format. New tags go where `format` says. A tag in the tag block
 * at the top of the body is taken out of the block, without leaving an empty line or bullet behind.
 * `inline` holds the tags Obsidian found in the body, at their offsets in `content`.
 */
export function applyChange(content: string, inline: InlineTag[], change: TagChange, format: TagFormat): string {
	const { lines } = split(content);
	const header = findHeader(lines, findFrontmatter(lines)?.body ?? 0);
	const [headerFrom, headerTo] = header ? lineRange(content, header.start, header.end) : [0, 0];
	// Removed tags in the tag block are taken out by `changeHeader`, which knows its layout.
	const outside = inline.filter(
		(t) => !(t.start >= headerFrom && t.start < headerTo && change.remove.has(stripHash(t.tag).toLowerCase())),
	);
	let result = applyToBody(content, outside, change);
	result = changeProperty(result, change, format);
	return changeHeader(result, change, format);
}
