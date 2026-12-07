import { describe, expect, test } from "bun:test";
import { applyChanges, locateTimeTags, retimeChanges } from "@musicbutler/lrc";
import {
	buildTimeline,
	moveEdits,
	rulerStep,
	targetBounds,
	timelineSeconds,
} from "../src/features/lyrics-sync/helpers/timeline.ts";
import { computePeaks, peakBetween } from "../src/features/lyrics-sync/helpers/waveform.ts";

const TEXT = "[ti:Song]\n[00:01.00] <00:01.00>la <00:01.50>li\n[00:04.00]lb\n[00:08.00]lc\n";

const model = (text: string, duration?: number) => buildTimeline(locateTimeTags(text), duration);

describe("buildTimeline", () => {
	test("ends each clip where the next one starts, and the last one at the duration", () => {
		const lines = model(TEXT, 10);
		expect(lines.map((l) => [l.key, l.start, l.end])).toEqual([
			["1:0", 1, 4],
			["2:0", 4, 8],
			["3:0", 8, 10],
		]);
		expect(lines[0]?.words.map((w) => [w.text, w.start, w.end])).toEqual([
			["la", 1, 1.5],
			["li", 1.5, 4],
		]);
	});

	test("sorts by time and gives the words to the first tag of a repeated line only", () => {
		const lines = model("[00:09.00][00:02.00] <00:02.00>a\n[00:05.00]b\n", 12);
		expect(lines.map((l) => [l.key, l.start])).toEqual([
			["0:1", 2],
			["1:0", 5],
			["0:0", 9],
		]);
		expect(lines.find((l) => l.key === "0:0")?.words).toHaveLength(1);
		expect(lines.find((l) => l.key === "0:1")?.words).toHaveLength(0);
	});

	test("shows a drag in progress through the overrides", () => {
		const base = model(TEXT, 10);
		const edits = moveEdits(base, { kind: "line", key: "2:0" }, 5, 10);
		const moved = buildTimeline(
			locateTimeTags(TEXT),
			10,
			new Map(edits.map((e) => [e.from, e.seconds])),
		);
		expect(moved.map((l) => [l.start, l.end])).toEqual([
			[1, 5],
			[5, 8],
			[8, 10],
		]);
	});

	test("reaches past the last clip when the duration is not known", () => {
		const lines = model("[00:03.00]a\n");
		expect(lines[0]?.end).toBe(7);
		expect(timelineSeconds(lines, undefined)).toBe(7);
	});
});

describe("moveEdits", () => {
	const lines = model(TEXT, 10);
	const apply = (edits: ReturnType<typeof moveEdits>) =>
		applyChanges(TEXT, retimeChanges(TEXT, edits));

	test("moves a line and its words by the same distance", () => {
		expect(apply(moveEdits(lines, { kind: "line", key: "1:0" }, 1.25, 10))).toBe(
			"[ti:Song]\n[00:01.25] <00:01.25>la <00:01.75>li\n[00:04.00]lb\n[00:08.00]lc\n",
		);
	});

	test("moves one word inside its line", () => {
		expect(apply(moveEdits(lines, { kind: "word", key: "1:w1" }, 2.345, 10))).toBe(
			"[ti:Song]\n[00:01.00] <00:01.00>la <00:02.35>li\n[00:04.00]lb\n[00:08.00]lc\n",
		);
	});

	test("stops a clip at its neighbours", () => {
		expect(targetBounds(lines, { kind: "line", key: "2:0" }, 10)).toEqual([1, 8]);
		expect(targetBounds(lines, { kind: "word", key: "1:w0" }, 10)).toEqual([1, 1.5]);
		expect(apply(moveEdits(lines, { kind: "line", key: "2:0" }, 99, 10))).toContain("[00:08.00]lb");
		expect(apply(moveEdits(lines, { kind: "line", key: "1:0" }, -3, 10))).toContain(
			"[00:00.00] <00:00.00>la <00:00.50>li",
		);
	});

	test("returns nothing for a target that is gone", () => {
		expect(moveEdits(lines, { kind: "line", key: "9:0" }, 1, 10)).toEqual([]);
	});
});

describe("rulerStep", () => {
	test("keeps the labels apart at every zoom", () => {
		expect(rulerStep(480)).toBe(0.25);
		expect(rulerStep(80)).toBe(1);
		expect(rulerStep(8)).toBe(10);
	});
});

describe("computePeaks", () => {
	test("takes the loudest sample of each bucket over every channel, scaled to 1", () => {
		const left = Float32Array.from([0.1, -0.2, 0, 0, 0.05, 0]);
		const right = Float32Array.from([0, 0, -0.4, 0, 0, 0.1]);
		const wf = computePeaks([left, right], 6, 3);
		expect(Array.from(wf.peaks)).toEqual([0.5, 1, 0.25]);
		expect(peakBetween(wf, 0, 0.4)).toBe(1);
		expect(peakBetween(wf, 0.7, 0.71)).toBe(0.25);
		expect(peakBetween(wf, 5, 6)).toBe(0);
	});
});
