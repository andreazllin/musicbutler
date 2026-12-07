/**
 * Locates the time tags of a text and moves single tags (the timeline of the
 * Lyrics Sync screen). Like `shiftTimestamps`, this is a text-level edit, not
 * a reparse: only the tags that move change, so the editor can apply the
 * changes as one undoable transaction and keep everything else byte for byte.
 */
import { collapseWhitespace, LEADING_TAGS_RE } from "./parse.ts";
import { formatClockMs, msFromParts } from "./time.ts";

/** One well-formed time tag. `from` and `to` are offsets into the whole text. */
export type TimeTag = { from: number; to: number; seconds: number };

/** A word tag and the text it times, up to the next word tag. */
export type WordTag = TimeTag & { text: string };

/**
 * The time tags of one timed source line. `lineTags` are the leading
 * `[mm:ss.xx]` tags in text order. `words` are the `<mm:ss.xx>` tags after
 * them. Text before the first word tag has no tag of its own, so it is not
 * in `words`.
 */
export type TimedLineTags = {
	sourceLine: number;
	text: string;
	lineTags: TimeTag[];
	words: WordTag[];
};

/** A replacement in the text. A list of them is sorted and does not overlap. */
export type TextChange = { from: number; to: number; insert: string };

/** Move the tag that starts at offset `from` to `seconds`. */
export type TagEdit = { from: number; seconds: number };

const LINE_TAG_G = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG_G = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const ANY_TAG_Y = /([[<])(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?([\]>])/y;
const NEWLINE_G = /\r?\n/g;

/**
 * The time tags of every timed line, in text order. It reads the text the
 * way `parse` does: a line is timed when it starts with at least one
 * well-formed `[mm:ss.xx]` tag, and only a timed line has word tags.
 */
export function locateTimeTags(text: string): TimedLineTags[] {
	const result: TimedLineTags[] = [];
	let start = 0;
	let sourceLine = 0;
	const visit = (end: number) => {
		const raw = text.slice(start, end);
		const located = locateInLine(raw, start, sourceLine);
		if (located) result.push(located);
	};
	for (const m of text.matchAll(NEWLINE_G)) {
		visit(m.index);
		start = m.index + m[0].length;
		sourceLine += 1;
	}
	visit(text.length);
	return result;
}

function locateInLine(raw: string, base: number, sourceLine: number): TimedLineTags | null {
	const lead = LEADING_TAGS_RE.exec(raw);
	if (!lead) return null;
	const lineTags: TimeTag[] = [];
	for (const m of lead[0].matchAll(LINE_TAG_G)) {
		const ms = msFromParts(m[1], m[2], m[3]);
		if (ms === null) continue;
		lineTags.push({ from: base + m.index, to: base + m.index + m[0].length, seconds: ms / 1000 });
	}
	if (lineTags.length === 0) return null;

	const restStart = lead[0].length;
	const rest = raw.slice(restStart);
	const tags: TimeTag[] = [];
	for (const m of rest.matchAll(WORD_TAG_G)) {
		const ms = msFromParts(m[1], m[2], m[3]);
		if (ms === null) continue;
		const from = base + restStart + m.index;
		tags.push({ from, to: from + m[0].length, seconds: ms / 1000 });
	}
	const words: WordTag[] = tags.map((tag, i) => {
		const next = tags[i + 1];
		const end = next ? next.from - base : raw.length;
		return { ...tag, text: collapseWhitespace(raw.slice(tag.to - base, end)) };
	});
	// The same plain lyric that `parse` gives: the words without their tags.
	const plain = collapseWhitespace(rest.replace(WORD_TAG_G, " "));
	return { sourceLine, text: plain, lineTags, words };
}

/**
 * The changes that move each tag of `edits` to its new time. A tag keeps its
 * bracket, its minute width, and three fraction digits when it had them.
 * Times are clamped at 0. An edit whose `from` is not the start of a
 * well-formed tag is ignored.
 */
export function retimeChanges(text: string, edits: TagEdit[]): TextChange[] {
	const changes: TextChange[] = [];
	const seen = new Set<number>();
	for (const edit of [...edits].sort((a, b) => a.from - b.from)) {
		if (seen.has(edit.from)) continue;
		seen.add(edit.from);
		ANY_TAG_Y.lastIndex = edit.from;
		const m = ANY_TAG_Y.exec(text);
		if (!m) continue;
		const [match, open, mm, ss, frac, close] = m;
		if ((open === "[") !== (close === "]")) continue;
		if (msFromParts(mm, ss, frac) === null) continue;
		const digits = frac?.length === 3 ? 3 : 2;
		const ms = Math.max(0, Math.round(edit.seconds * 1000));
		const insert = `${open}${formatClockMs(ms, digits, mm.length)}${close}`;
		if (insert !== match) changes.push({ from: edit.from, to: edit.from + match.length, insert });
	}
	return changes;
}

/** Applies sorted, non-overlapping changes to a text. */
export function applyChanges(text: string, changes: TextChange[]): string {
	let out = "";
	let at = 0;
	for (const change of changes) {
		out += text.slice(at, change.from) + change.insert;
		at = change.to;
	}
	return out + text.slice(at);
}
