// The computer's turns in rated games (server/bots.js, src/engine/ai/seeded.js): they can be worked out again exactly

import { test } from "node:test";
import assert from "node:assert/strict";
import { Bots, engineVersion } from "../../server/bots.js";
import { seededRandom, seededTurn } from "../../src/engine/ai/seeded.js";
import { loadBook } from "../../src/engine/ai/book.js";
import { exampleGame, moveFromLine } from "./helpers.js";

const MOVES = exampleGame("03_long_game.txt").lines.map(moveFromLine);

test("the seeded numbers are the same everywhere, spread out, and different for another seed", () => {
	const some = text => { const r = seededRandom(text); return Array.from({ length: 5000 }, r); };
	assert.deepEqual(some("seed:3").slice(0, 3), [0.3211543415673077, 0.04180946736596525, 0.4030064216349274]);
	const mean = some("seed:4").reduce((a, b) => a + b) / 5000;
	assert.ok(Math.abs(mean - 0.5) < 0.02 && some("seed:4").every(x => x >= 0 && x < 1));
	assert.notDeepEqual(some("seed:3").slice(0, 3), some("seed:4").slice(0, 3));
});

test("a turn is the same worked out again, in the worker or here, whatever was searched in between", async () => {
	const book = await loadBook();
	const bots = new Bots();
	try {
		const questions = [["random", 20], ["easy", 21], ["medium-150", 30], ["medium", 31], ["hard-3k", 40], ["hard-12k", 25], ["expert", 2]]
			.map(([level, plies]) => ({ level: String(level), moves: MOVES.slice(0, Number(plies)), seed: "s" }));
		const there = await Promise.all(questions.map(q => bots.choose(q)));
		const here = [...questions].reverse().map(q => seededTurn(q.moves, q.level, q.seed, book)).reverse();
		assert.deepEqual(there, here);
	} finally {
		await bots.close();
	}
});

test("a turn that can't be worked out is said to be so, and the next still is", async () => {
	const bots = new Bots();
	try {
		const bad = bots.choose({ moves: ["0b.", "1w. e2e8"].map(moveFromLine), level: "easy", seed: "s" });
		const good = bots.choose({ moves: MOVES.slice(0, 4), level: "easy", seed: "s" });
		await assert.rejects(bad);
		assert.ok((await good).from);
	} finally {
		await bots.close();
	}
	const slow = new Bots({ tooLongMs: 1 });
	await assert.rejects(slow.choose({ moves: MOVES.slice(0, 20), level: "hard-80k", seed: "s" }), /too long/);
	await slow.close();
});

test("the engine has a version", () => {
	assert.match(engineVersion(), /^[0-9a-f]{12}$/);
	assert.equal(engineVersion(), engineVersion());
});
