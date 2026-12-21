// legalTurns (src/engine/turns.js): every legal turn, each reaching a different position, checked against trying
// every move with every answer, over positions from the example games.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, cloneState, getPieces } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { getMoveDestinations } from "../../src/engine/castling.js";
import { findPotentialKings } from "../../src/engine/check.js";
import { positionHash } from "../../src/engine/position-hash.js";
import { legalTurns, eachLegalTurn, blankMove } from "../../src/engine/turns.js";
import { exampleGames, moveFromLine } from "./helpers.js";

// Every position of every example game (before each ply), with its name
function examplePositions() {
	const positions = [];
	for (const game of exampleGames()) {
		const state = createInitialState();
		game.lines.forEach((line, i) => {
			positions.push({ label: game.name + " before ply " + i, state: cloneState(state) });
			applyMove(state, moveFromLine(line));
		});
	}
	return positions;
}

// The positions the side to move can reach without declaring a potential check, found the slow way: every
// destination of every piece, with every combination of the three answers, with and without "Not a King" first
function bruteForceHashes(state) {
	const hashes = new Set();
	const inPotentialCheck = state.pcColor == state.turnColor && state.pcKing >= 0;
	for (const declare of inPotentialCheck ? [false, true] : [false]) {
		const notAKing = declare ? getPieces(state, state.turnColor)[state.pcKing].coords() : null;
		const moves = state.turnNumber == 0 ? [{ ...blankMove(), notAKing }] : [];
		if (state.turnNumber > 0) {
			for (const piece of getPieces(state, state.turnColor)) {
				if (piece.captured > -1) { continue; }
				for (const to of getMoveDestinations(state, piece.coords())) {
					for (const enPassant of [false, true]) {
						for (const promotion of [false, true]) {
							for (const castle of [false, true]) {
								moves.push({ ...blankMove(), notAKing, from: piece.coords(), to, enPassant, promotion, castle });
							}
						}
					}
				}
			}
		}
		for (const move of moves) {
			const after = cloneState(state);
			if (applyMove(after, move).ok) { hashes.add(positionHash(after)); }
		}
	}
	return hashes;
}

// Each turn's move, played on a copy, gives its `after`; no two reach the same position; the original is untouched
function checkTurns(state, turns, label) {
	const before = positionHash(state);
	const hashes = new Set();
	for (const { move, after } of turns) {
		const replayed = cloneState(state);
		assert.deepEqual(applyMove(replayed, move), { ok: true }, label + ": " + JSON.stringify(move));
		const hash = positionHash(after);
		assert.equal(positionHash(replayed), hash, label + ": the move doesn't give its position");
		assert.ok(!hashes.has(hash), label + ": two turns reach the same position");
		hashes.add(hash);
		assert.equal(move.resign, false, label);
	}
	assert.equal(positionHash(state), before, label + ": listing the turns changed the position");
	return hashes;
}

test("legalTurns without potential checks: exactly the positions trying everything reaches", () => {
	const positions = examplePositions();
	assert.ok(positions.some(p => p.state.pcColor == p.state.turnColor && p.state.pcKing >= 0),
		"some position is in potential check (so Not a King is covered)");
	// Every third position keeps the test quick
	for (const { label, state } of positions.filter((_, i) => i % 3 == 0)) {
		const hashes = checkTurns(state, legalTurns(state, { potentialChecks: false }), label);
		assert.deepEqual([...hashes].sort(), [...bruteForceHashes(state)].sort(), label);
		// The same positions without working out whether the game ends (as the search lists them)
		const fast = legalTurns(state, { potentialChecks: false, results: false });
		assert.deepEqual(fast.map(t => positionHash(t.after)).sort(), [...hashes].sort(), label + ": results: false");
		assert.ok(fast.every(t => t.after.result === null), label + ": results: false still gives a result");
	}
});

test("legalTurns with potential checks: the turns without, plus potential checks with attackers, on legal moves", () => {
	// Late positions, where there are few possible kings, as the computer opponent will use it
	const positions = examplePositions().filter(p => p.label.startsWith("03_long_game") || p.label.startsWith("06_checkmate"))
		.filter((_, i) => i % 4 == 0).slice(-12);
	let declared = 0;
	for (const { label, state } of positions) {
		const turns = legalTurns(state, { potentialChecks: true });
		const hashes = checkTurns(state, turns, label);
		const without = legalTurns(state, { potentialChecks: false });
		for (const { after } of without) {
			assert.ok(hashes.has(positionHash(after)), label + ": a turn without a potential check is missing");
		}
		const withPC = turns.filter(t => t.move.pcKing !== null);
		declared += withPC.length;
		// Each potential check has attackers, on a move that is legal without it
		for (const { move } of withPC) {
			assert.ok(move.pcAttackers.length > 0, label + ": a potential check with no attackers");
			const start = cloneState(state);
			const ok = applyMove(start, { ...move, pcKing: null, pcAttackers: [] }).ok;
			assert.ok(ok, label + ": the move under a potential check isn't legal on its own");
		}
		if (state.turnNumber > 0 && findPotentialKings(state).length > 0) {
			assert.ok(withPC.length > 0, label + ": no potential check offered");
		}
	}
	assert.ok(declared > 0, "some potential checks were listed");
});

test("legalTurns capturesOnly: the captures among all the turns, or those onto one square", () => {
	for (const { label, state } of examplePositions().filter((_, i) => i % 7 == 0)) {
		const captures = all => all.filter(t => t.move.to && state.board[t.move.to[0]][t.move.to[1]] !== null);
		const all = captures(legalTurns(state, { potentialChecks: false }));
		const listed = legalTurns(state, { capturesOnly: true });
		assert.deepEqual(listed.map(t => t.key).sort(), all.map(t => t.key).sort(), label);
		for (const { move } of listed.slice(0, 3)) {
			const onto = legalTurns(state, { capturesOnly: move.to ?? [] });
			assert.deepEqual(onto.map(t => t.key).sort(),
				all.filter(t => t.move.to?.join() == move.to?.join()).map(t => t.key).sort(), label + " onto " + move.to);
		}
	}
});

test("eachLegalTurn: the same turns, captures first when asked, leaving out those to skip", () => {
	for (const { label, state } of examplePositions().filter((_, i) => i % 9 == 0)) {
		const all = legalTurns(state, { potentialChecks: false });
		const isCapture = t => t.move.to !== null && state.board[t.move.to[0]][t.move.to[1]] !== null;
		const first = [...eachLegalTurn(state, { potentialChecks: false, capturesFirst: true })];
		assert.deepEqual(first.map(t => t.key).sort(), all.map(t => t.key).sort(), label);
		const firstQuiet = first.findIndex(t => !isCapture(t));
		assert.ok(firstQuiet == -1 || first.slice(firstQuiet).every(t => !isCapture(t)), label + ": a capture after a quiet move");
		const skip = new Set(all.slice(0, 2).map(t => t.key));
		const rest = [...eachLegalTurn(state, { potentialChecks: false }, skip)];
		assert.deepEqual(rest.map(t => t.key).sort(), all.slice(2).map(t => t.key).sort(), label + ": skip");
	}
});

test("legalTurns: Black's move 0 passes or declares; none once the game is over", () => {
	const start = createInitialState();
	const turns = legalTurns(start);
	assert.ok(turns.some(t => t.move.from === null && t.move.pcKing === null), "a pass");
	assert.ok(turns.every(t => t.move.from === null), "no piece moves on move 0");
	const over = createInitialState();
	assert.deepEqual(applyMove(over, { ...blankMove(), resign: true }), { ok: true });
	assert.deepEqual(legalTurns(over), []);
});
