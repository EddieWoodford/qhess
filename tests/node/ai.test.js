// The computer opponent (src/engine/ai): its evaluation, and the turns its search chooses.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, cloneState, getPieces } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
import { evaluate } from "../../src/engine/ai/evaluate.js";
import { Searcher, SearchJob, isLate, MATE } from "../../src/engine/ai/search.js";
import { exampleGame, moveFromLine, position, at, sq } from "./helpers.js";

// Small seeded random number generator (as random-games.test.js), so a game always repeats
function mulberry32(a) {
	return function () {
		a |= 0; a = a + 0x6D2B79F5 | 0;
		let t = Math.imul(a ^ a >>> 15, 1 | a);
		t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
		return ((t ^ t >>> 14) >>> 0) / 4294967296;
	};
}

// The position after the first plies of an example game
function exampleBefore(name, plies) {
	const state = createInitialState();
	for (const line of exampleGame(name).lines.slice(0, plies)) {
		assert.deepEqual(applyMove(state, moveFromLine(line)), { ok: true }, line);
	}
	return state;
}

// Play the computer's choice on a copy: the state after it
function played(state, level, rng = mulberry32(1)) {
	const choice = new Searcher().chooseTurn(state, level, rng);
	assert.ok(choice, "a turn was chosen");
	const after = cloneState(state);
	assert.deepEqual(applyMove(after, choice.move), { ok: true }, JSON.stringify(choice.move));
	return { after, choice };
}

test("evaluation: the start is even, and the score is the side to move's", () => {
	const start = createInitialState();
	assert.equal(evaluate(start), 0);
	// White a rook up: good for White to move, as bad for Black to move
	const whiteUp = position("w", { w: { e1: "K", a1: "R" }, b: { e8: "K" } });
	assert.ok(evaluate(whiteUp) >= 500 - 50);
	const blackToMove = position("b", { w: { e1: "K", a1: "R" }, b: { e8: "K" } });
	assert.equal(evaluate(blackToMove), -evaluate(whiteUp));
});

test("evaluation: an uncollapsed piece is worth the average of what it could be", () => {
	const start = createInitialState();
	const piece = at(start, "e2");
	const before = evaluate(start);
	piece.removewaves("Q"); // White's e2 can't be the queen: White has less to hope for there
	assert.equal(start.turnColor, "b"); // (Black's move 0)
	assert.ok(evaluate(start) > before, "better for Black");
});

test("Black's move 0: the computer passes", () => {
	const choice = new Searcher().chooseTurn(createInitialState(), "hard");
	assert.deepEqual(choice?.move, blankMove());
});

test("no turn once the game is over", () => {
	const mated = exampleBefore("06_checkmate.txt", Infinity);
	assert.equal(mated.result, "checkmate");
	assert.equal(new Searcher().chooseTurn(mated, "medium"), null);
});

test("Medium mates in one", () => {
	// The queen to b7, guarded by the king on c6
	const { after, choice } = played(position("w", { w: { b1: "Q", c6: "K" }, b: { a8: "K" } }), "medium");
	assert.equal(after.result, "checkmate");
	assert.equal(choice.score, MATE - 1);
});

test("Medium finds the example game's mate, a capture with a potential check", () => {
	const lines = exampleGame("06_checkmate.txt").lines;
	const { after } = played(exampleBefore("06_checkmate.txt", lines.length - 1), "medium");
	assert.equal(after.result, "checkmate");
});

test("every level takes a free rook", () => {
	for (const level of ["easy", "medium"]) {
		const { choice } = played(position("w", { w: { d1: "Q", h1: "K" }, b: { a8: "K", d7: "R" } }), level);
		assert.deepEqual(choice.move.to, sq("d7"), level);
	}
});

test("Medium doesn't leave its queen to be taken", () => {
	// The bishop on a7 (guarded by the king) attacks the queen on d4
	const { after } = played(position("w", { w: { d4: "Q", h1: "K" }, b: { a8: "K", a7: "B" } }), "medium");
	const queen = getPieces(after, "w").find(p => p.waves() == "Q");
	for (const { after: reply } of legalTurns(after, { potentialChecks: false })) {
		assert.equal(getPieces(reply, "w")[queen?.i ?? -1].captured, -1, "Black can take the queen");
	}
});

test("quiescence: a capture is scored with its recapture", () => {
	// The queen can take a pawn on d5 (guarded by the pawn on e6) or a free one on h5; one ply alone can't tell
	const state = position("w", { w: { d1: "Q", h1: "K" }, b: { a8: "K", d5: "P", e6: "P", h5: "P" } });
	for (let seed = 1; seed <= 5; seed++) {
		const { choice } = played(state, { depth: 1, randomness: 0, quiescence: 2 }, mulberry32(seed));
		assert.deepEqual(choice.move.to, sq("h5"), "seed " + seed);
	}
});

test("late in the game: few possible kings, or few pieces", () => {
	assert.equal(isLate(createInitialState()), false);
	assert.equal(isLate(position("w", { w: { d4: "Q", h1: "K" }, b: { a8: "K" } })), true);
});

test("against random play, the computer only plays legal turns, and declares potential checks only late", () => {
	for (let seed = 1; seed <= 4; seed++) {
		const rng = mulberry32(seed);
		const computer = new Searcher();
		const state = createInitialState();
		for (let ply = 0; ply < 40 && state.result === null; ply++) {
			const label = "seed " + seed + ", ply " + ply;
			let move;
			if (state.turnColor == "b") {
				move = computer.chooseTurn(state, "easy", rng)?.move;
				assert.ok(move, label + ": no turn chosen");
				if (move.pcKing) { assert.ok(isLate(state), label + ": a potential check early"); }
			} else {
				const turns = legalTurns(state, { potentialChecks: false });
				move = turns[Math.floor(rng() * turns.length)].move;
			}
			assert.deepEqual(applyMove(state, move), { ok: true }, label + ": " + JSON.stringify(move));
		}
	}
});

test("the same random numbers give the same turn", () => {
	const state = exampleBefore("03_long_game.txt", 20);
	for (const level of ["easy", "medium"]) {
		const a = new Searcher().chooseTurn(state, level, mulberry32(5));
		const b = new Searcher().chooseTurn(state, level, mulberry32(5));
		assert.deepEqual(a?.move, b?.move, level);
	}
});

test("a search done in short slices chooses as one done all at once", () => {
	for (const plies of [1, 20, 60]) {
		const state = exampleBefore("03_long_game.txt", plies);
		const whole = new Searcher().chooseTurn(state, "medium", mulberry32(3));
		const job = new SearchJob(new Searcher(), state, "medium", mulberry32(3));
		let choice, slices = 0;
		while ((choice = job.step(2)) === undefined) { slices++; }
		assert.deepEqual(choice?.move, whole?.move, "after " + plies + " plies");
		assert.equal(choice?.score, whole?.score);
		if (plies == 1) { assert.ok(slices > 0, "the opening takes more than one slice"); }
	}
});
