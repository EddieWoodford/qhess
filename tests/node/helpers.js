// Shared by the Node tests: the example games and their recorded snapshots.

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
import { getHistoryLines, parseMoveText } from "../../src/engine/notation.js";
import { createInitialState } from "../../src/engine/state.js";
import { applyMove, refreshChecks } from "../../src/engine/game.js";
import { coordstext2coords as sq } from "../../src/engine/utils.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The example games, as { name, lines } with one ply of notation per line
function exampleGames() {
	const dir = path.join(ROOT, "example_games");
	return readdirSync(dir).filter(f => f.endsWith(".txt")).sort().map(name => ({
		name,
		lines: getHistoryLines(readFileSync(path.join(dir, name), "utf8")),
	}));
}

// One example game by its file name, e.g. "06_checkmate.txt"
function exampleGame(name) {
	const game = exampleGames().find(g => g.name == name);
	if (!game) { throw new Error("no example game " + name); }
	return game;
}

// tests/snapshots.json (recorded by tests/test.html)
function snapshots() {
	return JSON.parse(readFileSync(path.join(ROOT, "tests", "snapshots.json"), "utf8"));
}

// A ply of notation as a move for applyMove / session.submitMove: plain data, without the turn label
function moveFromLine(line) {
	const { turn, ...move } = parseMoveText(line);
	return move;
}

// The written history as trimmed lines, to compare with a game file
function historyAsLines(history) {
	return history.split(/\r?\n/).map(l => l.trim());
}

// A move as applyMove takes it, from "e2" style squares (null for no move: Black's move 0)
function move(from, to, extra = {}) {
	return { notAKing: null, from: from ? sq(from) : null, to: to ? sq(to) : null,
		enPassant: false, promotion: false, castle: false, pcKing: null, pcAttackers: [], resign: false, ...extra };
}

// The position after Black's move 0 (a pass) and then the given plies, alternately White and Black.
// Each ply is [from, to] or [from, to, extra] (extra as for move()).
function play(...plies) {
	const state = createInitialState();
	assert.deepEqual(applyMove(state, move(null, null)), { ok: true });
	for (const ply of plies) {
		const [from, to, extra] = ply;
		assert.deepEqual(applyMove(state, move(from, to, extra)), { ok: true }, from + to);
	}
	return state;
}

// The piece on a square, given as "e2"
function at(state, square) {
	const [r, c] = sq(square);
	return state.board[r][c];
}


// Option indexes for each type (see constants.js)
const IDS = { P: [0, 1, 2, 3, 4, 5, 6, 7], R: [8, 9], N: [10, 11], B: [12, 13], Q: [14], K: [15] };

// A fully collapsed position, `turnColor` to move. placed: { w: { e1: "K", ... }, b: { ... } }.
// Each side's other pieces are captured, with the identities left over.
function position(turnColor, placed) {
	const state = createInitialState();
	state.turnNumber = 30;
	state.turnColor = turnColor;
	state.thisMove = "30" + turnColor + ". ";
	state.board = Array.from({ length: 8 }, () => Array(8).fill(null));
	for (const color of ["w", "b"]) {
		const pieces = state.pieces[color];
		const used = new Set();
		const oneHot = id => { used.add(id); return Array.from({ length: 16 }, (_, i) => (i == id ? 1 : 0)); };
		let pi = 0;
		for (const [square, type] of Object.entries(placed[color])) {
			const piece = pieces[pi++];
			piece.options = oneHot(IDS[type].find(id => !used.has(id)));
			[piece.r, piece.c] = sq(square);
			piece.hasmoved = 1;
			state.board[piece.r][piece.c] = piece;
		}
		for (; pi < 16; pi++) {
			pieces[pi].options = oneHot([...Array(16).keys()].find(id => !used.has(id)));
			pieces[pi].captured = 1;
		}
	}
	refreshChecks(state, turnColor);
	return state;
}

export { ROOT, exampleGames, exampleGame, snapshots, moveFromLine, historyAsLines, move, play, at, sq, position };
