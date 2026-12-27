// The squares the page offers for a piece (src/engine/game.js getOfferedDestinations): a known king, or the possible
// king under potential check, isn't offered a square where it would be in check.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState } from "../../src/engine/state.js";
import { applyMove, getOfferedDestinations } from "../../src/engine/game.js";
import { getMoveDestinations } from "../../src/engine/castling.js";
import { coords2text } from "../../src/engine/utils.js";
import { sq, moveFromLine, position } from "./helpers.js";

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
