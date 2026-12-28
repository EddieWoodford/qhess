// Elo ratings from rated games (server/ratings.js)

import { test } from "node:test";
import { LEVEL_INFO } from "../../src/client/level-info.js";
import assert from "node:assert/strict";
import { GameArchive } from "../../server/archive.js";
import { UserStore } from "../../server/users.js";
import { Ratings, expectedScore } from "../../server/ratings.js";

function setup() {
	const users = new UserStore(new GameArchive());
	const ratings = new Ratings(users);
	const [a, b] = ["a", "b"].map(key => users.signIn(key, "dev").id);
	let n = 0;
	const play = (w, b, winner, extra = {}) => ratings.settle({ gameId: "g" + n++, players: { w, b }, winner, reason: "checkmate", plies: ["0b.", "game " + n], ...extra });
	return { users, ratings, a: { user: a }, b: { user: b }, play, rating: p => /** @type {any} */ (users.get(p.user)) };
}

test("the formula: even is even, 400 points is 10 to 1", () => {
	assert.equal(expectedScore(1000, 1000), 0.5);
	assert.ok(Math.abs(expectedScore(1400, 1000) - 10 / 11) < 1e-9);
});

test("two players' ratings move by the same amount, and less after 20 games", () => {
	const { a, b, play, rating } = setup();
	assert.deepEqual(play(a, b, "w"), { w: { before: 1000, after: 1020 }, b: { before: 1000, after: 980 } });
	assert.deepEqual([rating(a).rating, rating(b).rating, rating(a).rated_games, rating(b).rated_games], [1020, 980, 1, 1]);
	const draw = /** @type {any} */ (play(b, a, null));
	assert.ok(draw.w.after > 980 && draw.b.after < 1020);
	for (let i = 0; i < 18; i++) { play(a, b, i % 2 ? "w" : "b"); }
	const late = /** @type {any} */ (play(a, b, "w"));
	const gain = late.w.after - late.w.before;
	assert.ok(gain > 5 && gain < 15, String(gain));
});

test("against the computer only the person's rating moves: a lot for an even level, hardly for an easy one", () => {
	const { a, play } = setup();
	const gain = (level, winner) => { const r = /** @type {any} */ (play(a, { level }, winner)); assert.equal(r.b.before, r.b.after); return r.w.after - r.w.before; };
	const even = 40 / (1 + 10 ** ((1000 - LEVEL_INFO.medium.elo) / 400)); // (a new player, at 1000)
	assert.ok(even > 15 && even < 25 && Math.abs(gain("medium", "w") - even) < 0.1);
	assert.ok(gain("easy", "w") < 0.4);
	assert.ok(gain("easy", "b") < -39);
});

test("a game counts once, as does the very same win against the computer", () => {
	const { a, b, play, rating, ratings } = setup();
	assert.ok(play(a, b, "w", { gameId: "once" }));
	assert.equal(play(a, b, "w", { gameId: "once" }), null);
	const plies = ["0b.", "the same"];
	assert.ok(play(a, { level: "medium" }, "w", { plies }));
	assert.equal(play(a, { level: "medium" }, "w", { plies }), null);
	assert.equal(rating(a).rated_games, 2);
	assert.ok(play(b, { level: "medium" }, "w", { plies })); // (someone else's first)
	assert.ok(play(a, { level: "hard" }, "w", { plies }));
	assert.ok(play(a, { level: "medium" }, "b", { plies }) && play(a, { level: "medium" }, "b", { plies })); // (losses all count)
	assert.deepEqual(ratings.changeOf("once", "b"), { before: 1000, after: 980 });
	assert.equal(ratings.changeOf("another", "w"), null);
});

test("after an account is deleted its opponents keep what they won", () => {
	const { users, a, b, play, rating, ratings } = setup();
	play(a, b, "w", { gameId: "g" });
	users.delete(b.user);
	assert.equal(rating(a).rating, 1020);
	assert.deepEqual(ratings.changeOf("g", "w"), { before: 1000, after: 1020 });
});
