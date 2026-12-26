// A king can't attack a king (src/engine/check.js): a piece that could be the king gives no check, and declares no
// potential check, with its king moves. king-attack-game.txt is the game that showed the need: its last move,
// d6-d7 by a king-or-pawn beside the known king on d8, used to be checkmate.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInitialState, cloneState } from "../../src/engine/state.js";
import { applyMove, choosePCKing, addPCAttacker, refreshChecks } from "../../src/engine/game.js";
import { findChecks, findPotentialKings, findPCAttackers } from "../../src/engine/check.js";
import { getPotentialMoves } from "../../src/engine/moves.js";
import { getHistoryLines } from "../../src/engine/notation.js";
import { legalTurns } from "../../src/engine/turns.js";
import { positionHash } from "../../src/engine/position-hash.js";
import { move, at, sq, moveFromLine } from "./helpers.js";

const LINES = getHistoryLines(readFileSync(new URL("./king-attack-game.txt", import.meta.url), "utf8"));

// The end of that game: White Bf5, b1 and g1 pawns, d7 and f1 king-or-pawn; Black Kd8, Ng5, Ra1; Black to move
function endOfGame() {
	const state = createInitialState();
	for (const line of LINES) { assert.deepEqual(applyMove(state, moveFromLine(line)), { ok: true }, line); }
	return state;
}

// Pieces put elsewhere on that board, as { square: [new square or null (off the board), waves to rule out] }
function arrange(changes) {
	const state = endOfGame();
	for (const [from, [to, ruledOut = ""]] of Object.entries(changes)) {
		const piece = at(state, from);
		piece.removewaves(ruledOut);
		state.board[piece.r][piece.c] = null;
		if (to) {
			[piece.r, piece.c] = sq(to);
			state.board[piece.r][piece.c] = piece;
		} else {
			piece.captured = 1;
		}
	}
	refreshChecks(state, state.turnColor);
	return state;
}

test("a possible king beside the known king gives no check: the game goes on", () => {
	const state = endOfGame();
	assert.equal(at(state, "d7").waves(), "KP");
	assert.equal(state.result, null);
	assert.equal(state.autoCheck, false);
	assert.match(state.history, /48w\. \(KP\)d6d7\(KP\)$/);
	// The king may stay beside it, but not go where it attacks as a pawn, nor take it (the bishop guards it)
	const kingMoves = legalTurns(state, { potentialChecks: false }).filter(t => String(t.move.from) == String(sq("d8"))).map(t => String(t.move.to));
	assert.deepEqual(kingMoves.sort(), [sq("c7"), sq("e7")].map(String).sort());
});

test("as its other types it still gives check", () => {
	assert.equal(arrange({ d7: ["e7"] }).autoCheck, true); // (a pawn on e7 attacks d8)
});

test("a possible king can't take the known king beside it", () => {
	const state = endOfGame();
	assert.deepEqual(applyMove(state, move("d8", "c7")), { ok: true }); // beside the king-or-pawn on d7
	assert.ok(!getPotentialMoves(state, sq("d7")).some(to => String(to) == String(sq("c7"))));
	assert.equal(applyMove(cloneState(state), move("d7", "c7")).ok, false);
	// Moving away beside it, or on as a pawn, are both still there
	const tos = legalTurns(state).filter(t => String(t.move.from) == String(sq("d7"))).map(t => String(t.move.to));
	assert.ok(tos.includes(String(sq("d8"))) && tos.includes(String(sq("e7"))), tos.join(" "));
});

test("nobody can make a possible king beside the known king the king", () => {
	// Black taking White's other possible king would: its own king would be beside a king
	const state = arrange({ a1: ["a1"], b1: [null] });
	assert.equal(at(state, "f1").waves(), "KP");
	const before = positionHash(state);
	const taken = applyMove(cloneState(state), move("a1", "f1"));
	assert.equal(taken.ok, false);
	assert.match(taken.error ?? "", /leaves the mover in check/);
	assert.equal(positionHash(state), before);
	// Away from the king it can be done
	const away = arrange({ d7: ["h2"], b1: [null] });
	assert.deepEqual(applyMove(away, move("a1", "f1")), { ok: true });
	assert.equal(at(away, "h2").waves(), "K");
});

test("two known kings still keep apart", () => {
	const state = arrange({ d7: ["d6", "P"], f1: ["f2", "K"] }); // White's king on d6
	assert.equal(at(state, "d6").waves(), "K");
	assert.equal(findChecks(state, "b").autoCheck, false);
	for (const to of ["c7", "d7", "e7"]) {
		assert.equal(applyMove(cloneState(state), move("d8", to)).ok, false, to);
	}
});

test("a potential check can't be declared with king moves, and rules the king out of its attackers", () => {
	// White to move 2 of a new game: a piece of its own put beside, or in line with, a black possible king
	const beside = (waves, on) => {
		const state = createInitialState();
		applyMove(state, move(null, null));
		const piece = at(state, "e2");
		state.board[piece.r][piece.c] = null;
		[piece.r, piece.c] = sq(on);
		state.board[piece.r][piece.c] = piece;
		piece.removewaves([..."KQBNRP"].filter(w => !waves.includes(w)).join(""));
		return state;
	};
	const kings = state => findPotentialKings(state).map(String);
	assert.ok(!kings(beside("KP", "e6")).includes(String(sq("e7")))); // only a king could take straight ahead
	const state = beside("KP", "e6");
	assert.ok(kings(state).includes(String(sq("d7"))));
	assert.equal(choosePCKing(state, sq("d7")).ok, true);
	assert.ok(findPCAttackers(state).map(String).includes(String(sq("e6"))));
	assert.equal(addPCAttacker(state, sq("e6")).ok, true);
	assert.equal(at(state, "e6").waves(), "P");
	assert.deepEqual(findChecks(state, "b").attackerCoords, [sq("e6")]);
	// The king itself declares nothing
	const king = beside("K", "e6");
	assert.equal(choosePCKing(king, sq("d7")).ok, true); // (others could attack it, along lines e2 opened)
	assert.ok(!findPCAttackers(king).map(String).includes(String(sq("e6"))));
	assert.equal(addPCAttacker(king, sq("e6")).ok, false);
});
