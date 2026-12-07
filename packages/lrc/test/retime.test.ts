import { describe, expect, test } from "bun:test";
import { applyChanges, locateTimeTags, retimeChanges } from "../src/index.ts";

describe("locateTimeTags", () => {
	test("finds the line tags and the word tags with their offsets", () => {
		const text = "[ar:Someone]\n[00:01.00] <00:01.00>la <00:01.50>li\n\nplain\n[00:03.00]lb\n";
		const lines = locateTimeTags(text);
		expect(lines.map((l) => l.sourceLine)).toEqual([1, 4]);
		const [first, second] = lines;
		expect(first?.text).toBe("la li");
		expect(first?.lineTags.map((t) => [text.slice(t.from, t.to), t.seconds])).toEqual([
			["[00:01.00]", 1],
		]);
		expect(first?.words.map((w) => [text.slice(w.from, w.to), w.seconds, w.text])).toEqual([
			["<00:01.00>", 1, "la"],
			["<00:01.50>", 1.5, "li"],
		]);
		expect(second?.words).toEqual([]);
		expect(second?.text).toBe("lb");
	});

	test("keeps the offsets right across CRLF line endings", () => {
		const text = "[00:01.00]a\r\n[00:02.00]b\r\n";
		const tags = locateTimeTags(text).map((l) => l.lineTags[0]);
		expect(tags.map((t) => t && text.slice(t.from, t.to))).toEqual(["[00:01.00]", "[00:02.00]"]);
	});

	test("lists every leading tag of a repeated line and skips malformed ones", () => {
		const text = "[00:10.00][99:99.99][00:50.00]chorus\n[1:2]not timed\n";
		const lines = locateTimeTags(text);
		expect(lines).toHaveLength(1);
		expect(lines[0]?.lineTags.map((t) => t.seconds)).toEqual([10, 50]);
	});

	test("ignores word tags on an untimed line", () => {
		expect(locateTimeTags("<00:01.00>la\n")).toEqual([]);
	});
});

describe("retimeChanges", () => {
	test("moves one tag and leaves the rest of the text as it is", () => {
		const text = "[00:01.00]a\n[00:02.00] <00:02.00>b <00:02.50>c\n";
		const word = locateTimeTags(text)[1]?.words[1];
		if (!word) throw new Error("no word");
		const out = applyChanges(text, retimeChanges(text, [{ from: word.from, seconds: 2.75 }]));
		expect(out).toBe("[00:01.00]a\n[00:02.00] <00:02.00>b <00:02.75>c\n");
	});

	test("keeps three fraction digits and the minute width, and clamps at zero", () => {
		const text = "[000:01.000]a\n[00:02.00]b\n";
		const [a, b] = locateTimeTags(text).map((l) => l.lineTags[0]);
		if (!a || !b) throw new Error("no tags");
		const out = applyChanges(
			text,
			retimeChanges(text, [
				{ from: a.from, seconds: 61.2345 },
				{ from: b.from, seconds: -1 },
			]),
		);
		expect(out).toBe("[001:01.235]a\n[00:00.00]b\n");
	});

	test("ignores an offset that is not the start of a tag, and a move to the same time", () => {
		const text = "[00:01.00]a\n";
		expect(retimeChanges(text, [{ from: 3, seconds: 5 }])).toEqual([]);
		expect(retimeChanges(text, [{ from: 0, seconds: 1 }])).toEqual([]);
	});
});
