"use strict";

// One of a side's 16 pieces: where it is, and which of the 16 identities it could still be.

import { wave2optidxs, wave2bits, ALL_BITS, DARK_BISHOP, LIGHT_BISHOP, isLightSquare } from "./constants.js";
import { ismember } from "./utils.js";
import { getPotentialMoves } from "./moves.js";

// The piece types, in the order waves() lists them
const ALL_WAVES = "KQBNRP";
// waves() for each pattern of options (as a 16-bit number), filled in as they come up
/** @type {(string | undefined)[]} */
const WAVES_OF_BITS = Array(1 << 16);

// Options as bits <-> as an array of 16 0/1 values
const bitsToArray = bits => Array.from({ length: 16 }, (_, oi) => (bits >> oi) & 1);
const arrayToBits = options => options.reduce((bits, v, oi) => bits | ((v ? 1 : 0) << oi), 0);

class Piece {
	/** @param {number} i @param {number} r @param {number} c @param {"w" | "b"} color */
	constructor(i, r, c, color) {
		this.i = i; // 0-15: the piece's place in its side's list (state.pieces[color]), from its starting square
		this.r = r; // row
		this.c = c; // column
		this.color = color;
		this.captured = -1; // turn number when this piece was captured. -1 indicates not yet captured
		this.hasmoved = 0; // 1 once this piece has moved
		this.promoted = 0; // 1 once this piece is a promoted pawn
		// optionBits: the identities this piece could still be, one bit each (bit i = identity i):
		// P1,P2,P3,P4,P5,P6,P7,P8,R1,R2,N1,N2,Bb,Bw,Q, K
		// 0  1  2  3  4  5  6  7  8  9  10 11 12 13 14 15
		// Once promoted, optionBits keeps the pawn identity it was (so the army still adds up), and
		// promotedBits holds what it could be now, in the same layout. See activeBits.
		// (Numbers rather than arrays: a search copies pieces many times.)
		this.optionBits = ALL_BITS;
		this.promotedBits = 0;
		this.ruleOutOtherBishop();
	}
	// The options as an array of 16 0/1 values (a copy; setting it sets them). For tests and the page's
	// snapshot fingerprint: the engine itself uses optionBits.
	get options() {
		return bitsToArray(this.optionBits);
	}
	set options(options) {
		this.optionBits = arrayToBits(options);
	}
	// promotedBits as an array, or [] if not promoted
	get promotedOptions() {
		return this.promoted ? bitsToArray(this.promotedBits) : [];
	}
	coords() {
		return [this.r,this.c];
	}
	clone() {
		// An independent copy. Field by field: much faster than a generic copy, and a search makes many.
		const copy = Object.create(Piece.prototype);
		copy.i = this.i;
		copy.r = this.r;
		copy.c = this.c;
		copy.color = this.color;
		copy.captured = this.captured;
		copy.hasmoved = this.hasmoved;
		copy.promoted = this.promoted;
		copy.optionBits = this.optionBits;
		copy.promotedBits = this.promotedBits;
		return copy;
	}
	// The bits that say what this piece could be now
	activeBits() {
		return this.promoted ? this.promotedBits : this.optionBits;
	}
	// Rule out the identities in `bits` from what this piece could be now
	removeBits(bits) {
		if (this.promoted) {
			this.promotedBits &= ~bits;
		} else {
			this.optionBits &= ~bits;
		}
	}
	// A bishop stays on its colour of square: rule out the one for the other colour
	ruleOutOtherBishop() {
		this.removeBits(1 << (isLightSquare(this.r, this.c) ? DARK_BISHOP : LIGHT_BISHOP));
	}
	// Become a promoted pawn: a queen, rook, knight or bishop (of the colour of square it is on).
	// Its optionBits stay as the pawn it was.
	promote() {
		this.promoted = 1;
		this.promotedBits = ALL_BITS;
		this.removewaves("KP");
		this.ruleOutOtherBishop();
	}
	removewaves(waves) {
		// Rule out each of these types ("KQ" rules out king and queen)
		let bits = 0;
		for (const wave of waves) {
			bits |= wave2bits(wave);
		}
		this.removeBits(bits);
	}
	updateOptionsByDest(state, destCoords) {
		// Rule out the types that couldn't have moved to destCoords
		for (const wave of this.waves()) {
			if (!ismember(destCoords, getPotentialMoves(state, [this.r, this.c], wave))) {
				this.removewaves(wave);
			}
		}
	}
	waves() {
		// The types this piece could still be, e.g. "KQRP" (in the order K Q B N R P)
		// The answer depends only on the bits, so it is worked out once for each pattern of them
		const bits = this.activeBits();
		let waves = WAVES_OF_BITS[bits];
		if (waves === undefined) {
			waves = [...ALL_WAVES].filter(wave => wave2optidxs(wave).some(oi => (bits >> oi) & 1)).join("");
			WAVES_OF_BITS[bits] = waves;
		}
		return waves;
	}
	wavesWithBishopColor() {
		// waves(), with the bishop marked as dark-squared ("Bb") or light-squared ("Bw")
		const bishop = (this.activeBits() >> DARK_BISHOP) & 1 ? "Bb" : "Bw";
		return this.waves().replace("B", bishop);
	}
}

export { Piece };
