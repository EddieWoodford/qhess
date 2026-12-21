"use strict";

// How good a position looks, for the computer opponent's search: a score in centipawns (a pawn is 100) from the
// point of view of the side to move. Pure functions of the game state; no page code. Fast, as the search calls it
// for every position it stops at: no move generation.
//
// - Material: each piece on the board is worth the average of the identities it could still be (a piece that
//   could be anything is worth ~2.4 pawns, as 8 of its 15 identities are pawns). Each army always adds up to a
//   full one, so this is the full army less what has been captured.
// - Hiding the king: while several pieces could be the king, the opponent can't simply check it.
// - The centre: a little for pieces nearer the middle (not for a piece known to be the king, nor a known pawn).

import { getPieces, oppColor } from "../state.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../piece.js").Piece} Piece */

// Each identity's worth, in option order: P1..P8, R1, R2, N1, N2, Bb, Bw, Q, K. The king's worth is not material:
// it can't be captured.
const IDENTITY_VALUES = [100, 100, 100, 100, 100, 100, 100, 100, 500, 500, 300, 300, 300, 300, 900, 0];
const KING_BIT = 1 << 15;
const PAWN_BITS = 0xFF;

// For each extra piece that could be the king (up to HIDING_CAP of them)
const HIDING_BONUS = 25;
const HIDING_CAP = 5;
// For each step nearer the middle of the board (0 to 3 steps)
const CENTRE_BONUS = 4;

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

// The score of one side's pieces on their own
/** @param {Piece[]} pieces */
function sideScore(pieces) {
	let score = 0;
	let possibleKings = 0;
	for (const piece of pieces) {
		if (piece.captured > -1) { continue; }
		const bits = piece.activeBits();
		score += valueOfBits(bits);
		if (bits & KING_BIT) { possibleKings++; }
		if (bits != KING_BIT && (bits & ~PAWN_BITS) != 0) {
			// 0 on the edge, 3 on the four middle squares
			score += CENTRE_BONUS * (7 - Math.max(Math.abs(2 * piece.r - 7), Math.abs(2 * piece.c - 7))) / 2;
		}
	}
	score += HIDING_BONUS * (Math.min(possibleKings, HIDING_CAP) - 1);
	return score;
}

// The position's score for the side to move: positive is good for it
/** @param {GameState} state */
function evaluate(state) {
	return sideScore(getPieces(state, state.turnColor)) - sideScore(getPieces(state, oppColor(state.turnColor)));
}

export { evaluate, valueOfBits, IDENTITY_VALUES };
