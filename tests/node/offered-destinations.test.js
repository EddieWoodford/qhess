// The squares the page offers for a piece (src/engine/game.js getOfferedDestinations): a known king, or the possible
// king under potential check, isn't offered a square where it would be in check.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState } from "../../src/engine/state.js";
import { applyMove, getOfferedDestinations, getAttackersIfMoved, getMateAttacks } from "../../src/engine/game.js";
import { getMoveDestinations } from "../../src/engine/castling.js";
import { coords2text } from "../../src/engine/utils.js";
import { sq, move, moveFromLine, position, exampleGame } from "./helpers.js";

const LINES = [
	"0b. <h2+ c7 h7>",
	"1w. [h2](KQBNRP)d2xd7(QR)<e7+ d7 e2>",
	"1b. [e7](KQBNRP)f8e6(N)",
	"2w. (KQBNRP)a2a3(KQRP)",
	"2b. (KQBNRP)g8h6(N)",
	"3w. (KQBNRP)b2b3(KQRP)",
	"3b. (KQBRP)g7g6(KQRP)",
	"4w. (QR)d7d6(QR)",
	"4b. (KQBRP)e8g8(K) O-O",
	"5w. (KQBNRP)a1g7(QB)+",
];

function after(plies) {
	const state = createInitialState();
	for (const line of LINES.slice(0, plies)) { assert.deepEqual(applyMove(state, moveFromLine(line)), { ok: true }, line); }
	return state;
}

const names = squares => [...new Set(squares.map(coords2text))].sort();

test("a known king is only offered squares out of check", () => {
	const state = after(LINES.length);
	assert.deepEqual(names(getMoveDestinations(state, sq("g8"))), ["g7", "h8"]);
	assert.deepEqual(names(getOfferedDestinations(state, sq("g8"))), ["g7"]); // h8 is attacked from g7
});

test("nor is the possible king under potential check offered squares where it would still be in it", () => {
	const state = after(2); // e7 under potential check from d7 and e2
	const all = names(getMoveDestinations(state, sq("e7")));
	const offered = names(getOfferedDestinations(state, sq("e7")));
	assert.deepEqual(all.filter(s => !offered.includes(s)), ["d6", "e6"]);
	// Another possible king, not the one under potential check, keeps all its squares
	assert.deepEqual(getOfferedDestinations(state, sq("d8")), getMoveDestinations(state, sq("d8")));
});

test("another piece is still offered moves that leave its king in check", () => {
	const state = position("w", { w: { e1: "K", e2: "R" }, b: { e8: "R", a8: "K" } });
	assert.ok(names(getOfferedDestinations(state, sq("e2"))).includes("d2"));
});

test("the attackers of a square that isn't offered, and none for one that is", () => {
	const known = after(LINES.length);
	assert.deepEqual(names(getAttackersIfMoved(known, sq("g8"), sq("h8"))), ["g7"]);
	assert.deepEqual(getAttackersIfMoved(known, sq("g8"), sq("g7")), []);
	assert.deepEqual(getAttackersIfMoved(known, sq("g8"), sq("g6")), []); // out of its reach
	assert.deepEqual(getAttackersIfMoved(known, sq("h7"), sq("h5")), []); // not the king
	const possible = after(2);
	assert.deepEqual(names(getAttackersIfMoved(possible, sq("e7"), sq("e6"))), ["e2"]); // (d7 only if it is a queen)
	assert.deepEqual(names(getAttackersIfMoved(possible, sq("e7"), sq("d6"))), ["d7"]);
	assert.deepEqual(getAttackersIfMoved(possible, sq("e7"), sq("d7")), []);
});

test("... also after checkmate, through the king's own square", () => {
	const state = position("w", { w: { g1: "K", a7: "R", b2: "R" }, b: { h8: "K" } });
	assert.deepEqual(applyMove(state, move("b2", "b8")), { ok: true });
	assert.equal(state.result, "checkmate");
	assert.deepEqual(names(getAttackersIfMoved(state, sq("h8"), sq("g8"))), ["b8"]);
	assert.deepEqual(names(getAttackersIfMoved(state, sq("h8"), sq("h7"))), ["a7"]);
	assert.equal(state.result, "checkmate");
});

const attacks = state => getMateAttacks(state).attacks.map(squares => squares.map(coords2text).join(">")).sort();

const mateSquares = state => [...new Set(getMateAttacks(state).squares.map(coords2text))].sort();

test("why it is checkmate: every attack round the king, one along each line, to its last square; and every square attacked", () => {
	const state = position("w", { w: { g1: "K", a7: "R", b2: "R" }, b: { h8: "K" } });
	assert.deepEqual(attacks(state), []); // not checkmate yet
	assert.deepEqual(mateSquares(state), []);
	assert.deepEqual(applyMove(state, move("b2", "b8")), { ok: true });
	assert.deepEqual(attacks(state), ["a7>h7", "b8>h8"]); // (not also to g7 and g8)
	assert.deepEqual(mateSquares(state), ["g7", "g8", "h7", "h8"]);

	const example = createInitialState();
	for (const line of exampleGame("06_checkmate.txt").lines) { applyMove(example, moveFromLine(line)); }
	assert.deepEqual(attacks(example), ["c4>g8", "e5>h8", "h6>g7", "h6>h7"]);
	assert.deepEqual(mateSquares(example), ["g7", "g8", "h7", "h8"]);
});
