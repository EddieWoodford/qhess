// A known king is never beside a piece that could be the other king (src/engine/game.js ruleOutKingsBesideKing).
// king-attack-game.txt is the game that showed the need: its last move, d6-d7 by a king-or-pawn beside the known
// king on d8, was written as checkmate; it shows the piece to be a pawn.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInitialState, cloneState } from "../../src/engine/state.js";
import { applyMove, startMove, refreshChecks } from "../../src/engine/game.js";
import { getHistoryLines } from "../../src/engine/notation.js";
import { move, at, sq, moveFromLine } from "./helpers.js";

const LINES = getHistoryLines(readFileSync(new URL("./king-attack-game.txt", import.meta.url), "utf8"));

// That game before its last move: White Bf5, b1 and g1 pawns, d6 and f1 king-or-pawn; Black Kd8, Ng5, Ra1; White to
// move. changes: pieces put elsewhere, as { square: new square, or null for off the board }.
/** @param {Record<string, string | null>} [changes] @param {"w" | "b"} [turnColor] */
function beforeLastMove(changes = {}, turnColor = "w") {
	const state = createInitialState();
	for (const line of LINES.slice(0, -1)) { assert.deepEqual(applyMove(state, moveFromLine(line)), { ok: true }, line); }
	for (const [from, to] of Object.entries(changes)) {
		const piece = at(state, from);
		state.board[piece.r][piece.c] = null;
		if (to) {
			[piece.r, piece.c] = sq(to);
			state.board[piece.r][piece.c] = piece;
		} else {
			piece.captured = 1;
		}
	}
	state.turnColor = turnColor;
	refreshChecks(state, turnColor);
	return state;
}

test("a possible king moving beside the known king is shown not to be the king", () => {
	const state = beforeLastMove();
	assert.equal(at(state, "d6").waves(), "KP");
	assert.deepEqual(applyMove(state, move("d6", "d7")), { ok: true });
	assert.equal(at(state, "d7").waves(), "P");
	assert.equal(at(state, "f1").waves(), "K"); // the only one left
	assert.equal(state.autoCheck, false);
	assert.equal(state.result, null);
	assert.match(state.history, /48w\. \(KP\)d6d7\(P\)$/);
});

test("the known king can't move beside a possible king", () => {
	const state = beforeLastMove({ f5: "h1", d6: "b6" }, "b");
	assert.match(applyMove(cloneState(state), move("d8", "c7")).error ?? "", /leaves the mover in check/);
	assert.deepEqual(applyMove(state, move("d8", "d7")), { ok: true }); // two squares away
	assert.equal(at(state, "b6").waves(), "KP");
});

test("a piece that must be the king can't move beside the known king", () => {
	const alone = beforeLastMove({ f1: "h1" });
	at(alone, "h1").removewaves("K");
	at(alone, "d6").removewaves("P");
	const result = startMove(cloneState(alone), sq("d6"), sq("d7"));
	assert.equal(result.movedIntoCheck, true);
	assert.equal(applyMove(alone, move("d6", "d7")).ok, false);
});

test("nor can the last possible kings all be beside it", () => {
	const state = beforeLastMove({ f1: "c7", f5: "h3" }); // (not a position a game reaches)
	const result = startMove(state, sq("d6"), sq("d7"));
	assert.equal(result.ok, true);
	assert.equal(result.movedIntoCheck, true);
});

test("a capture that shows the king rules out the capturer's possible kings beside it", () => {
	// Black's king could also be a pawn, as could a piece on h7
	const state = beforeLastMove({ d6: "e2", d8: "d3" });
	const king = at(state, "d3");
	const spare = state.pieces.b.find(p => p.captured > -1 && p.waves() == "P" && !p.promoted);
	assert.ok(spare);
	spare.captured = -1;
	[spare.r, spare.c] = sq("h7");
	state.board[spare.r][spare.c] = spare;
	king.optionBits = spare.optionBits = king.optionBits | spare.optionBits;
	refreshChecks(state, "w");
	assert.equal(at(state, "e2").waves(), "KP");
	assert.equal(at(state, "d3").waves(), "KP"); // two possible kings side by side

	assert.deepEqual(applyMove(state, move("f5", "h7")), { ok: true });
	assert.equal(at(state, "d3").waves(), "K");
	assert.equal(at(state, "e2").waves(), "P");
	assert.equal(at(state, "f1").waves(), "K");
});
