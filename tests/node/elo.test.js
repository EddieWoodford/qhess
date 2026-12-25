// The match tool's Elo ratings (tools/elo.js)

import test from "node:test";
import assert from "node:assert/strict";
import { eloRatings } from "../../tools/elo.js";

// `count` games of a against b, a scoring `share` of the points
const games = (a, b, count, share) => Array.from({ length: count }, () => ({ white: a, black: b, score: share }));
const expected = gap => 1 / (1 + 10 ** (-gap / 400));

test("ratings: two players, by the Elo formula", () => {
	const [a, b] = eloRatings(games("b", "a", 10000, 10 / 11), ["a", "b"]);
	assert.equal(a.elo, 0);
	assert.ok(Math.abs(b.elo - 400) < 1, String(b.elo));
	assert.ok(b.measured);
	assert.equal(b.games, 10000);
});

test("ratings: known ones come back from their expected results, whoever has White", () => {
	const truth = { a: 0, b: 150, c: 420, d: 1100 };
	const names = Object.keys(truth);
	const results = names.flatMap(x => names.filter(y => y != x).flatMap(y => games(x, y, 5000, expected(truth[x] - truth[y]))));
	for (const { name, elo } of eloRatings(results, names)) {
		assert.ok(Math.abs(elo - truth[name]) < 2, name + " " + elo);
	}
});

test("ratings: the margin holds the truth about 95% of the time", () => {
	let seed = 1;
	const rng = () => (seed = seed * 48271 % 2147483647) / 2147483647;
	const truth = { a: 0, b: 150, c: 300 };
	let held = 0;
	for (let i = 0; i < 400; i++) {
		const play = (x, y) => Array.from({ length: 60 }, () => ({ white: x, black: y, score: rng() < expected(truth[x] - truth[y]) ? 1 : 0 }));
		const c = eloRatings([...play("a", "b"), ...play("c", "b")], ["a", "b", "c"])[2];
		if (Math.abs(c.elo - truth.c) < c.margin) { held++; }
	}
	assert.ok(held > 365 && held < 395, held + " of 400");
});

test("ratings: a clean sweep gives a number, but not a measured one", () => {
	const ratings = eloRatings([...games("b", "a", 10, 0.6), ...games("c", "b", 6, 1), ...games("d", "c", 10, 0.6)], ["a", "b", "c", "d"]);
	assert.deepEqual(ratings.map(r => r.measured), [true, true, false, false]);
	assert.ok(ratings.every(r => Number.isFinite(r.elo)));
	assert.ok(ratings[2].elo > ratings[1].elo + 400);
});
