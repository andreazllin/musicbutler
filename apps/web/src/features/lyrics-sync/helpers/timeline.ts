import type { TagEdit, TimedLineTags } from "@musicbutler/lrc";

/**
 * The timeline model. A line tag is a clip on the line track, and a word tag
 * is a clip on the word track. LRC has start times only, so a clip ends where
 * the next one starts. Moving a clip moves its start tag, and a line clip
 * takes its words with it.
 */
export type TimelineWord = {
	/** Stable across retimes: the source line and the index of the word tag. */
	key: string;
	/** Offset of the tag in the text. */
	from: number;
	start: number;
	end: number;
	text: string;
};

export type TimelineLine = {
	/** Stable across retimes: the source line and the index of the line tag. */
	key: string;
	from: number;
	start: number;
	end: number;
	text: string;
	sourceLine: number;
	/** The word tags of the source line. Only the first line tag of a source line has them. */
	words: TimelineWord[];
};

/** The part of the timeline a drag or a key moves. */
export type TimelineTarget = { kind: "line"; key: string } | { kind: "word"; key: string };

/** A clip with no next clip and no known duration ends this long after its start. */
const LAST_CLIP_SECONDS = 4;

/**
 * Builds the clips from the located tags. `overrides` maps a tag offset to a
 * time that replaces the time in the text: a drag in progress shows through
 * it before the text changes. Line clips come back sorted by start.
 */
export function buildTimeline(
	tags: TimedLineTags[],
	totalSeconds: number | undefined,
	overrides?: ReadonlyMap<number, number>,
): TimelineLine[] {
	const at = (from: number, seconds: number) => overrides?.get(from) ?? seconds;
	const lines: TimelineLine[] = [];
	for (const source of tags) {
		source.lineTags.forEach((tag, tagIndex) => {
			const words =
				tagIndex === 0
					? source.words.map((w, i) => ({
							key: `${source.sourceLine}:w${i}`,
							from: w.from,
							start: at(w.from, w.seconds),
							end: 0,
							text: w.text,
						}))
					: [];
			lines.push({
				key: `${source.sourceLine}:${tagIndex}`,
				from: tag.from,
				start: at(tag.from, tag.seconds),
				end: 0,
				text: source.text,
				sourceLine: source.sourceLine,
				words,
			});
		});
	}
	// Stable: lines that share a time keep their text order.
	lines.sort((a, b) => a.start - b.start);
	lines.forEach((line, i) => {
		const next = lines[i + 1];
		line.end = next
			? next.start
			: Math.max(line.start, totalSeconds ?? line.start + LAST_CLIP_SECONDS);
		line.words.forEach((word, j) => {
			const nextWord = line.words[j + 1];
			word.end = Math.max(word.start, nextWord ? nextWord.start : line.end);
		});
	});
	return lines;
}

/** The longest time the timeline has to show: the duration, or the end of the last clip. */
export function timelineSeconds(lines: TimelineLine[], totalSeconds: number | undefined): number {
	const last = lines[lines.length - 1];
	const lastEnd = last ? Math.max(last.end, ...last.words.map((w) => w.end)) : 0;
	return Math.max(totalSeconds ?? 0, lastEnd);
}

type Located = { line: TimelineLine; index: number; word?: TimelineWord; wordIndex?: number };

export function findTarget(lines: TimelineLine[], target: TimelineTarget): Located | null {
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		if (!line) continue;
		if (target.kind === "line") {
			if (line.key === target.key) return { line, index };
			continue;
		}
		const wordIndex = line.words.findIndex((w) => w.key === target.key);
		if (wordIndex >= 0) return { line, index, word: line.words[wordIndex], wordIndex };
	}
	return null;
}

/**
 * The earliest and latest start a target can move to. A clip cannot pass its
 * neighbours, so the order of the lines and of the words in a line stays as it
 * is. A word stays inside its line.
 */
export function targetBounds(
	lines: TimelineLine[],
	target: TimelineTarget,
	totalSeconds: number,
): [number, number] | null {
	const found = findTarget(lines, target);
	if (!found) return null;
	const { line, index, word, wordIndex } = found;
	if (!word || wordIndex === undefined) {
		const prev = lines[index - 1];
		const next = lines[index + 1];
		return [prev ? prev.start : 0, next ? next.start : Math.max(totalSeconds, line.start)];
	}
	const prevWord = line.words[wordIndex - 1];
	const nextWord = line.words[wordIndex + 1];
	return [prevWord ? prevWord.start : line.start, nextWord ? nextWord.start : line.end];
}

/** The start of a target, or null when the timeline does not have it. */
export function targetStart(lines: TimelineLine[], target: TimelineTarget): number | null {
	const found = findTarget(lines, target);
	if (!found) return null;
	return (found.word ?? found.line).start;
}

/** Rounds to the centisecond that an LRC tag can hold. */
export function toCentiseconds(seconds: number): number {
	return Math.round(seconds * 100) / 100;
}

/**
 * The tag edits that move a target to `start`. A line takes its words with it,
 * by the same distance. The start is clamped to the bounds of the target.
 */
export function moveEdits(
	lines: TimelineLine[],
	target: TimelineTarget,
	start: number,
	totalSeconds: number,
): TagEdit[] {
	const found = findTarget(lines, target);
	const bounds = targetBounds(lines, target, totalSeconds);
	if (!found || !bounds) return [];
	const clamped = toCentiseconds(Math.min(bounds[1], Math.max(bounds[0], start)));
	if (found.word) return [{ from: found.word.from, seconds: clamped }];
	const delta = clamped - found.line.start;
	return [
		{ from: found.line.from, seconds: clamped },
		...found.line.words.map((w) => ({ from: w.from, seconds: toCentiseconds(w.start + delta) })),
	];
}

/** A ruler step, in seconds, that keeps the labels at least `minPx` apart. */
export function rulerStep(pxPerSecond: number, minPx = 64): number {
	const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
	return steps.find((s) => s * pxPerSecond >= minPx) ?? 600;
}
