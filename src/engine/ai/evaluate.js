"use strict";

// How good a position looks, for the computer opponent's search: a score in centipawns (a pawn is 100) from the
// point of view of the side to move. Pure functions of the game state; no page code. Fast, as the search calls it
// for every position it stops at: no move generation.
//
// - Material: each army always adds up to a full one, so a side has the full army, less what has been captured, plus
//   what its promotions gained. What has been captured is worth what the captured pieces could have been, together:
//   over every way of giving the side's 16 pieces different identities from what each could be, equally likely, the
//   average worth of the captured ones (lostValue). Two captured pieces that could each have been the queen can't
//   both have been (averaging each on its own counted two halves of a queen). Where an identity sits on the board
//   doesn't change it: a piece that turns out to be the queen hasn't gained anything (an earlier version averaged
//   each piece on the board instead, so pinning a piece down as a queen looked like winning material, and Hard threw
//   queens and rooks away for pawns).
// - Knowing a piece is strong: a share (KNOWN_WEIGHT) of how much more (or less) its average identity is worth than
//   an unknown piece's, as a known queen can act as one now. Without it Hard played worse in matches.
// - Or instead of that, with `freedom` (only Expert: search.js LEVELS): FREEDOM_BONUS for each type (pawn, rook, ...) each piece could still be. So revealing a piece costs a
//   little, strong or weak, and showing where the queen is costs more, as no other piece can be it then. It beat KNOWN_WEIGHT 77.5% to 22.5% over 162 games (tools/reveal-tests.js).
// - Hiding the king: while several pieces could be the king, the opponent can't simply check it. For a side at least
//   WINNING behind in material, each possible king fewer than HUNT_CAP costs HUNT_BONUS: the side ahead, to win,
//   has to find the king (with potential checks: see search.js isLate), and gains by each one it rules out. (Not
//   from more than HUNT_CAP: falling behind early, with every piece a possible king, mustn't look like a gain.)
// - The centre: a little for pieces nearer the middle (not for a piece known to be the king, nor a known pawn).
// - Pawns going forward: for a piece that could be a pawn, ADVANCE_BONUS by how far it has come (most on the rank
//   before promoting), times the share of its identities that are pawns.

import { getPieces, oppColor } from "../state.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../piece.js").Piece} Piece */

// Each identity's worth, in option order: P1..P8, R1, R2, N1, N2, Bb, Bw, Q, K. The king's worth is not material:
// it can't be captured.
const IDENTITY_VALUES = [100, 100, 100, 100, 100, 100, 100, 100, 500, 500, 300, 300, 300, 300, 900, 0];
const KING_BIT = 1 << 15;
const PAWN_BITS = 0xFF;

// What it's worth to know a piece is strong (or weak), as a share of how far its average value is from an unknown
// piece's: a known queen or rook can act as one now. Only a share, as no material is gained by finding it out.
const KNOWN_WEIGHT = 0.25;
// With freedom, instead: for each type a piece could still be
const FREEDOM_BONUS = 20;

// For each extra piece that could be the king (up to HIDING_CAP of them)
const HIDING_BONUS = 25;
const HIDING_CAP = 5;
// How far ahead in material is winning, and what each of the loser's possible kings fewer than HUNT_CAP then costs
// it
const WINNING = 300;
const HUNT_BONUS = 60;
const HUNT_CAP = 6;
// For each step nearer the middle of the board (0 to 3 steps)
const CENTRE_BONUS = 4;
// For a pawn this many ranks from where pawns start (5: one step from promoting)
const ADVANCE_BONUS = [0, 5, 10, 25, 50, 100];

// The worth of a piece that could be any of `bits` (as Piece.activeBits): the average over them. Worked out once
// for each pattern.
/** @type {(number | undefined)[]} */
const VALUE_OF_BITS = Array(1 << 16);
function valueOfBits(bits) {
	let value = VALUE_OF_BITS[bits];
	if (value === undefined) {
		let sum = 0, count = 0;
		for (let oi = 0; oi < 16; oi++) {
			if ((bits >> oi) & 1) { sum += IDENTITY_VALUES[oi]; count++; }
		}
		value = count ? sum / count : 0;
		VALUE_OF_BITS[bits] = value;
	}
	return value;
}

const UNKNOWN_VALUE = valueOfBits(0xFFFF);

// How many types (P, R, N, B, Q, K) a piece that could be any of `bits` could be
/** @param {number} bits */
function typesOf(bits) {
	return +((bits & PAWN_BITS) != 0) + +((bits & 0x300) != 0) + +((bits & 0xC00) != 0) + +((bits & 0x3000) != 0)
		+ +((bits & 0x4000) != 0) + +((bits & KING_BIT) != 0);
}

// How likely each piece is to be each identity, over every way of giving the pieces different identities from their
// options, equally likely: worked out by Sinkhorn scaling (the table of piece x identity possibilities scaled, rows
// then columns, until each sums to 1), a close and quick estimate of the exact count (within ~0.7 pawns of it on
// a whole game's positions, usually ~0.2).
const SINKHORN_ROUNDS = 10;
const table = new Float64Array(256);

// The worth of what a side has lost: its captured pieces' identities, together (see Material above). Kept for
// each pattern of the side's options, as the search meets the same ones again and again.
/** @type {Map<string, number>} */
const lostCache = new Map();
const LOST_CACHE_SIZE = 100000;
/** @param {Piece[]} pieces */
function lostValue(pieces) {
	if (!pieces.some(piece => piece.captured > -1)) { return 0; }
	let key = "";
	for (const piece of pieces) {
		key += (piece.captured > -1 ? "x" : ",") + piece.optionBits;
	}
	let lost = lostCache.get(key);
	if (lost !== undefined) { return lost; }
	const n = pieces.length;
	for (let i = 0; i < n; i++) {
		const bits = pieces[i].optionBits;
		for (let j = 0; j < 16; j++) { table[i * 16 + j] = (bits >> j) & 1; }
	}
	for (let round = 0; round < SINKHORN_ROUNDS; round++) {
		for (let i = 0; i < n; i++) {
			let sum = 0;
			for (let j = 0; j < 16; j++) { sum += table[i * 16 + j]; }
			if (sum > 0) { for (let j = 0; j < 16; j++) { table[i * 16 + j] /= sum; } }
		}
		for (let j = 0; j < 16; j++) {
			let sum = 0;
			for (let i = 0; i < n; i++) { sum += table[i * 16 + j]; }
			if (sum > 0) { for (let i = 0; i < n; i++) { table[i * 16 + j] /= sum; } }
		}
	}
	lost = 0;
	for (let i = 0; i < n; i++) {
		if (pieces[i].captured == -1) { continue; }
		let sum = 0, worth = 0;
		for (let j = 0; j < 16; j++) { sum += table[i * 16 + j]; worth += table[i * 16 + j] * IDENTITY_VALUES[j]; }
		if (sum > 0) { lost += worth / sum; }
	}
	if (lostCache.size >= LOST_CACHE_SIZE) { lostCache.clear(); }
	lostCache.set(key, lost);
	return lost;
}

// The share of the identities in `bits` that are pawns
/** @param {number} bits */
function pawnShare(bits) {
	let pawns = 0, all = 0;
	for (; bits; bits &= bits - 1) { all++; if ((bits & -bits) & PAWN_BITS) { pawns++; } }
	return pawns / all;
}

// How much more material the side to move has than its opponent (what each has lost, as lostValue)
/** @param {GameState} state */
function materialLead(state) {
	return lostValue(getPieces(state, oppColor(state.turnColor))) - lostValue(getPieces(state, state.turnColor));
}

// The score of one side's pieces on their own (its material counted from a full army, which both sides have).
// lost: its lostValue; losing: it's at least WINNING behind; freedom: see evaluate.
/** @param {Piece[]} pieces @param {number} lost @param {boolean} losing @param {boolean} freedom */
function sideScore(pieces, lost, losing, freedom) {
	let score = 0;
	let possibleKings = 0;
	for (const piece of pieces) {
		if (piece.captured > -1) { continue; } // (counted together: lostValue)
		const bits = piece.activeBits();
		if (freedom) {
			score += FREEDOM_BONUS * typesOf(bits);
		} else {
			score += KNOWN_WEIGHT * (valueOfBits(bits) - UNKNOWN_VALUE);
		}
		if (piece.promoted) {
			score += valueOfBits(bits) - valueOfBits(piece.optionBits); // what it is now, for the pawn it was
		}
		if (bits & KING_BIT) { possibleKings++; }
		if ((bits & PAWN_BITS) != 0) {
			const advanced = piece.color == "w" ? 6 - piece.r : piece.r - 1;
			if (advanced > 0) { score += ADVANCE_BONUS[advanced] * pawnShare(bits); }
		}
		if (bits != KING_BIT && (bits & ~PAWN_BITS) != 0) {
			// 0 on the edge, 3 on the four middle squares
			score += CENTRE_BONUS * (7 - Math.max(Math.abs(2 * piece.r - 7), Math.abs(2 * piece.c - 7))) / 2;
		}
	}
	score += HIDING_BONUS * (Math.min(possibleKings, HIDING_CAP) - 1);
	if (losing) { score -= HUNT_BONUS * (HUNT_CAP - Math.min(possibleKings, HUNT_CAP)); }
	return score - lost;
}

// The position's score for the side to move: positive is good for it. freedom: value what pieces could still be,
// rather than known strong pieces (see the top)
/** @param {GameState} state */
function evaluate(state, freedom = false) {
	const mine = getPieces(state, state.turnColor), theirs = getPieces(state, oppColor(state.turnColor));
	const myLost = lostValue(mine), theirLost = lostValue(theirs);
	return sideScore(mine, myLost, myLost - theirLost >= WINNING, freedom)
		- sideScore(theirs, theirLost, theirLost - myLost >= WINNING, freedom);
}

export { evaluate, valueOfBits, lostValue, materialLead, WINNING, IDENTITY_VALUES };
