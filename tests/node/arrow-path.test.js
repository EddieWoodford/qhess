// The arrows' shape (src/client/arrow-path.js), and the copy of it in tools/arrow-tuner.html.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ARROW_HEADS, arrowPath } from "../../src/client/arrow-path.js";

// Where an arrow's line starts and ends: [x0, y0, x1, y1]
/** @param {Parameters<typeof arrowPath>} args */
const ends = (...args) => (arrowPath(...args).match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);

test("without a look: to the centre of the square, or to its edge", () => {
	assert.deepEqual(ends([6, 4], [4, 4]), [4.5, 6.38, 4.5, 4.5]);
	assert.deepEqual(ends([6, 4], [4, 4], true), [4.5, 6.38, 4.5, 5]);
});

test("depth sets how far into both squares an arrow starts and ends", () => {
	const at = depth => ends([6, 4], [4, 4], true, { head: "open", width: 0.05, depth });
	assert.deepEqual(at(0), [4.5, 6, 4.5, 5]);
	assert.deepEqual(at(0.5), [4.5, 6.25, 4.5, 4.75]);
	assert.deepEqual(at(1), [4.5, 6.5, 4.5, 4.5]);
	assert.deepEqual(ends([7, 0], [5, 2], false, { head: "open", width: 0.05, depth: 0 }), [1, 7, 2, 6]); // corner to corner
});

test("every head style makes a path, also on an arrow with no length left", () => {
	for (const head of Object.keys(ARROW_HEADS)) {
		for (const depth of [0, 0.5, 1]) {
			assert.doesNotMatch(arrowPath([6, 4], [5, 4], false, { head, width: 0.2, depth }), /NaN|Infinity/);
		}
	}
});

test("tools/arrow-tuner.html has the same code", () => {
	const shared = file => readFileSync(new URL("../../" + file, import.meta.url), "utf8").replaceAll("\r\n", "\n")
		.match(/\/\/ ---- shared with[^\n]*\n([\s\S]*?)\/\/ ---- end of shared/)?.[1];
	assert.ok(shared("src/client/arrow-path.js"));
	assert.equal(shared("tools/arrow-tuner.html"), shared("src/client/arrow-path.js"));
});
