"use strict";

// How good a position looks, for the computer opponent's search: a score in centipawns (a pawn is 100) from the
// point of view of the side to move. Pure functions of the game state; no page code. Fast, as the search calls it
// for every position it stops at: no move generation.
//
// - Material: each army always adds up to a full one, so a side has the full army, less what has been captured
//   (each captured piece worth the average of the identities it could have been: losing a piece known to be a queen
//   or rook costs ~7 pawns, an unknown one ~2.4), plus what its promotions gained. Where an identity sits doesn't
//   change it: a piece that turns out to be the queen hasn't gained anything (an earlier version averaged each piece
//   on the board instead, so pinning a piece down as a queen looked like winning material, and Hard threw queens
//   and rooks away for pawns).
// - Knowing a piece is strong: a share (KNOWN_WEIGHT) of how much more (or less) its average identity is worth than
//   an unknown piece's, as a known queen can act as one now. Without it Hard played worse in matches.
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

// What it's worth to know a piece is strong (or weak), as a share of how far its average value is from an unknown
// piece's: a known queen or rook can act as one now. Only a share, as no material is gained by finding it out.
const KNOWN_WEIGHT = 0.25;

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

const UNKNOWN_VALUE = valueOfBits(0xFFFF);

// The score of one side's pieces on their own (its material counted from a full army, which both sides have)
/** @param {Piece[]} pieces */
function sideScore(pieces) {
	let score = 0;
	let possibleKings = 0;
	for (const piece of pieces) {
		if (piece.captured > -1) {
			score -= valueOfBits(piece.optionBits); // (a promoted pawn's: the pawn; its promotion is lost with it)
			continue;
		}
		const bits = piece.activeBits();
		score += KNOWN_WEIGHT * (valueOfBits(bits) - UNKNOWN_VALUE);
		if (piece.promoted) {
			score += valueOfBits(bits) - valueOfBits(piece.optionBits); // what it is now, for the pawn it was
		}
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
