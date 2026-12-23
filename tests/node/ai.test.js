// The computer opponent (src/engine/ai): its evaluation, and the turns its search chooses.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, cloneState, getPieces } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { parseMoveText, getHistoryLines } from "../../src/engine/notation.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
import { evaluate, lostValue } from "../../src/engine/ai/evaluate.js";
import { Searcher, SearchJob, isLate, steadyRating, MATE, LEVELS } from "../../src/engine/ai/search.js";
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
// Hard with a positions budget instead of its time limit, so that it plays the same whatever the machine's load
const HARD = { ...LEVELS.hard, timeMs: undefined, nodes: 30000 };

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

test("evaluation: captured pieces are valued together, as they can't both have been the queen", () => {
	const bit = name => 1 << { R1: 8, R2: 9, Bb: 12, Q: 14 }[name];
	// A could have been Q or the dark bishop, B Q or a rook, the other 14 anything: of the 5 ways A and B can be
	// different, worth 1400, 1400, 1200, 800 and 800, the average is 1120 (each on its own averages 600 + 633)
	const pieces = [
		{ captured: 3, optionBits: bit("Q") | bit("Bb") },
		{ captured: 4, optionBits: bit("Q") | bit("R1") | bit("R2") },
		...Array.from({ length: 14 }, () => ({ captured: -1, optionBits: 0xFFFF })),
	];
	const lost = lostValue(/** @type {any} */ (pieces));
	assert.ok(Math.abs(lost - 1120) < 40, "lost " + lost + " (an estimate: see lostValue)");
});

test("evaluation: finding out a piece is a queen gains only a little, or with freedom costs some; losing a known queen or rook costs its worth", () => {
	const start = createInitialState();
	const before = evaluate(start), freeBefore = evaluate(start, true);
	const e2 = at(start, "e2");
	e2.removewaves("KBNRP"); // White's e2 is the queen (Black to move: worse for Black)
	assert.ok(before - evaluate(start) > 0 && before - evaluate(start) < 200, "worth " + (before - evaluate(start)));
	assert.equal(evaluate(start, true) - freeBefore, 100); // (five types fewer)
	// From a game where Hard gave a queen-or-rook for a pawn's worth: 1w. a2xa7 (QR), 1b. b8xa7
	const state = createInitialState();
	for (const line of ["0b.", "1w. (KQBNRP)a2xa7(QR)", "1b. (KQBNRP)b8xa7(KQBP)"]) {
		const { turn, ...move } = parseMoveText(line);
		assert.deepEqual(applyMove(state, move), { ok: true }, line);
	}
	assert.ok(evaluate(state) < -300, "White to move should be well down, is " + evaluate(state));
});

test("only Expert scores positions by freedom, and a Searcher forgets the scores of the other way", () => {
	assert.deepEqual(Object.keys(LEVELS).filter(name => LEVELS[name].freedom), ["expert"]);
	const state = createInitialState();
	for (const line of ["0b.", "1w. (KQBNRP)a2xa7(QR)", "1b. (KQBNRP)b8xa7(KQBP)"]) {
		const { turn, ...move } = parseMoveText(line);
		assert.deepEqual(applyMove(state, move), { ok: true }, line);
	}
	const level = { depth: 2, randomness: 0 }, free = { ...level, freedom: true };
	const choose = (searcher, l) => { const c = searcher.chooseTurn(state, l, () => 0.5); return [c.move, c.score]; };
	const both = new Searcher();
	const old = choose(both, level);
	assert.deepEqual(choose(both, free), choose(new Searcher(), free));
	assert.notEqual(old[1], choose(new Searcher(), free)[1]);
	assert.deepEqual(choose(both, level), old);
});

test("a positions budget: the search stops at it, and the same position gets the same answer", () => {
	const state = createInitialState();
	applyMove(state, blankMove());
	const a = new Searcher().chooseTurn(state, HARD, mulberry32(3));
	const b = new Searcher().chooseTurn(state, HARD, mulberry32(3));
	assert.deepEqual([a?.move, a?.score, a?.depth, a?.nodes], [b?.move, b?.score, b?.depth, b?.nodes]);
	const depth1 = /** @type {any} */ (new Searcher().chooseTurn(state, { ...HARD, depth: 1 }, mulberry32(3))).nodes;
	assert.ok((a?.nodes ?? 0) <= depth1 + HARD.nodes, a?.nodes + " positions for a budget of " + HARD.nodes + " after depth 1's " + depth1);
});

test("without randomness, a turn only shown as scoring as well as the best ('no better') is never played", () => {
	// From a match game: at depth 3 taking the queen-or-bishop on e4 is best; c2c5 and b1b4 only came back as "no
	// better", and one of them used to be picked at random, though c2c5 hangs a queen-or-rook
	const state = createInitialState();
	for (const line of ["0b.", "1w. (KQBNRP)b2d3(N)", "1b. (KQBNRP)g7xg2(QR)", "2w. (KQBNRP)h1xg2(KQBP)", "2b. (KQBNRP)b7e4(QB)"]) {
		const { turn, ...move } = parseMoveText(line);
		assert.deepEqual(applyMove(state, move), { ok: true }, line);
	}
	for (const seed of [1, 2, 3, 4, 5, 6]) {
		const choice = new Searcher().chooseTurn(state, { depth: 3, randomness: 0, quiescence: 4 }, mulberry32(seed));
		assert.deepEqual(choice?.move.to, sq("e4"), "seed " + seed); // (with g2 or d2)
	}
});

test("where the search ends, a piece left hanging is seen (not only recaptures)", () => {
	// From a game against Hard: after 4w. c2d2 White's queen-or-bishop on b4 can be taken by c5xb4, though nothing
	// was just captured there. Searched to depth 1, Black takes it.
	const state = createInitialState();
	for (const line of ["0b.", "1w. (KQBNRP)a2xa7(QR)", "1b. (KQBNRP)b8xa7(KQBP)", "2w. (KQBNRP)g2xb7(QB)",
		"2b. (KQBNRP)a8xb7(KQBNRP)", "3w. (KQBNRP)d2b4(QB)", "3b. (KQBNRP)c7c5(KQBNRP)", "4w. (KQBNRP)c2d2(KQBNRP)"]) {
		const { turn, ...move } = parseMoveText(line);
		assert.deepEqual(applyMove(state, move), { ok: true }, line);
	}
	const searcher = new Searcher();
	searcher.quiescence = 4;
	const gain = searcher.quiesce(state, -1e9, 1e9, 4) - evaluate(state);
	assert.ok(gain > 100, "taking it gains " + gain); // (White can take back on b4)
	const choice = new Searcher().chooseTurn(state, { depth: 1, randomness: 0, quiescence: 4 }, mulberry32(1));
	assert.deepEqual([choice?.move.from, choice?.move.to], [sq("c5"), sq("b4")]);
});

test("a pawn about to promote: worth more the further it has come, and promoting is seen where the search ends", () => {
	const pawnOn = square => position("w", { w: { e1: "K", [square]: "P" }, b: { h8: "K", h6: "P" } });
	assert.ok(evaluate(pawnOn("a7")) - evaluate(pawnOn("a2")) >= 80, "a7 over a2");
	const searcher = new Searcher();
	const gain = searcher.quiesce(pawnOn("a7"), -1e9, 1e9, 4) - evaluate(pawnOn("a7"));
	assert.ok(gain > 200, "promoting gains " + gain);
	const choice = new Searcher().chooseTurn(pawnOn("a7"), { depth: 1, randomness: 0, quiescence: 4 }, mulberry32(1));
	assert.deepEqual([choice?.move.from, choice?.move.to], [sq("a7"), sq("a8")]); // (a known pawn: it promotes)
});

test("Hard doesn't open by capturing (each capture can be taken back)", () => {
	const state = createInitialState();
	applyMove(state, blankMove());
	const { after } = played(state, HARD);
	assert.doesNotMatch(getHistoryLines(after.history).at(-1) ?? "", /x/);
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

test("the rating shown is the average of the last two depths' scores, but a mate as it is", () => {
	const state = exampleBefore("01_short_opening.txt", 5);
	const score = depth => /** @type {number} */ (new Searcher().chooseTurn(state, { depth, randomness: 0, quiescence: 4 }, () => 0.5)?.score);
	const choice = new Searcher().chooseTurn(state, { depth: 2, randomness: 0, quiescence: 4 }, () => 0.5);
	assert.notEqual(score(1), score(2));
	assert.equal(choice?.score, score(2));
	assert.equal(choice?.rating, (score(1) + score(2)) / 2);
	assert.equal(steadyRating(50, null), 50);
	assert.equal(steadyRating(MATE - 3, 200), MATE - 3);
	assert.equal(steadyRating(-200, 3 - MATE), -200);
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

test("quiescence: a capture that loses material is left out, even with no plies left to see the recapture", () => {
	// Qxd5 wins a pawn and loses the queen to exd5. With one ply of captures the recapture can't be seen, so only
	// leaving the capture out keeps the score at the standing evaluation.
	const state = position("w", { w: { d1: "Q", h1: "K" }, b: { a8: "K", d5: "P", e6: "P" } });
	const searcher = new Searcher();
	assert.equal(searcher.quiesce(state, -1e9, 1e9, 1), evaluate(state));
	// (the pawn on e6 taken away, the capture is kept)
	const free = position("w", { w: { d1: "Q", h1: "K" }, b: { a8: "K", d5: "P" } });
	assert.ok(searcher.quiesce(free, -1e9, 1e9, 1) > evaluate(free) + 50);
});

test("check extension: a knight fork (check, the king moves, the knight takes) is seen from a ply's search", () => {
	// Ne5-f3+ attacks the known king on e1 and the rook on d4. Without the extension, a ply's search would end on the
	// check (no capture to play out) and miss the rook.
	const state = position("b", { w: { e1: "K", d4: "R" }, b: { a8: "K", e5: "N" } });
	const choice = new Searcher().chooseTurn(state, { depth: 1, randomness: 0, quiescence: 4 }, mulberry32(1));
	assert.deepEqual([choice?.move.from, choice?.move.to], [sq("e5"), sq("f3")]);
	assert.ok((choice?.score ?? 0) > 300, "score " + choice?.score);
});

test("late in the game: few possible kings, or few pieces", () => {
	assert.equal(isLate(createInitialState()), false);
	assert.equal(isLate(position("w", { w: { d4: "Q", h1: "K" }, b: { a8: "K" } })), true);
});

test("a side well ahead may hunt a hidden king with potential checks before it's late", () => {
	// Black has five pieces, any of which could be the king (the others pawns); White a queen and a rook more
	const hidden = (even = false) => {
		const state = position("w", { w: { e1: "K", d1: "Q", a1: "R" },
			b: { a7: "P", b7: "P", c7: "P", d7: "P", e8: "K", ...(even ? { d8: "Q", h8: "R" } : {}) } });
		for (const square of ["a7", "b7", "c7", "d7", "e8"]) {
			at(state, square).options = Array.from({ length: 16 }, (_, i) => (i < 4 || i == 15 ? 1 : 0));
		}
		return state;
	};
	assert.equal(isLate(hidden()), true, "White, well ahead, hunts");
	assert.equal(isLate(hidden(true)), false, "not when Black has a queen and rook too");
	// The more of the loser's pieces could be the king, the worse for it
	const fewer = hidden();
	at(fewer, "a7").options = Array.from({ length: 16 }, (_, i) => (i < 4 ? 1 : 0));
	assert.ok(evaluate(fewer) - evaluate(hidden()) >= 60, "ruling out a king is worth it to the winner");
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

test("Random plays any legal turn, without a search", () => {
	const state = exampleBefore("03_long_game.txt", 20);
	const legal = legalTurns(state, { potentialChecks: new Searcher().potentialChecks(state) }).map(t => JSON.stringify(t.move));
	const rng = mulberry32(1);
	const played = new Set();
	for (let i = 0; i < 60; i++) {
		const choice = new Searcher().chooseTurn(state, "random", rng);
		assert.equal(choice?.nodes, 0);
		assert.ok(legal.includes(JSON.stringify(choice?.move)));
		played.add(JSON.stringify(choice?.move));
	}
	assert.ok(played.size > 15, played.size + " different turns in 60");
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
