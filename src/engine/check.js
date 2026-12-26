"use strict";

// Check and potential check. Pure functions of the game state; no page code.
//
// A king can't attack a king, so a piece that could be the king never attacks the other side's king (or possible king)
// with its king moves, only as the other types it could be (and moves.js has no king move onto a known king). The one
// exception is a piece known to be the king: the two known kings do count as attacking each other, which is what keeps
// them apart. Neither side can end its turn with them side by side, even by a collapse: its own king would be in check.

import { ismember } from "./utils.js";
import { getPieces, oppColor, defPiece } from "./state.js";
import { getPotentialMoves } from "./moves.js";
/** @typedef {import("./state.js").GameState} GameState */
/** @typedef {import("./piece.js").Piece} Piece */

// The types a piece attacks a possible king as
/** @param {Piece} piece */
const attackingWaves = piece => piece.waves().replace("K", "");

// Does `piece` keep the known king off `king`: could it capture it there, or is it the other known king, beside it?
/** @param {GameState} state @param {Piece} piece @param {number[]} king */
function attacksKnownKing(state, piece, king) {
	return piece.waves() == "K" ? Math.max(Math.abs(piece.r - king[0]), Math.abs(piece.c - king[1])) == 1
		: ismember(king, getPotentialMoves(state, piece.coords()));
}

// Could `piece` capture the piece on `king`, which could be the king?
/** @param {GameState} state @param {Piece} piece @param {number[]} king */
function couldAttackPossibleKing(state, piece, king) {
	return ismember(king, getPotentialMoves(state, piece.coords(), attackingWaves(piece)));
}

// ... and is it certain to be able to, whichever type it turns out to be? (Not if that could be the king.)
/** @param {GameState} state @param {Piece} piece @param {number[]} king */
function surelyAttacksPossibleKing(state, piece, king) {
	return [...piece.waves()].every(wave => wave != "K" && ismember(king, getPotentialMoves(state, piece.coords(), wave)));
}

// Is the king of `color` in check?
// Returns { autoCheck, potCheck, kingCoords, attackerCoords }:
//   autoCheck: true if `color` has a fully collapsed king that an opponent piece could capture.
//              kingCoords/attackerCoords are then that king and every piece attacking it.
//   potCheck:  true if there is no collapsed king, but a potential check was declared on `color` and its
//              potential king is still attacked by a piece that could make that capture in every one of its waves.
//              kingCoords is then the potential king (returned even with no attackers).
/** @param {GameState} state */
function findChecks(state, color) {
	// First look for Auto Check:
	let autoCheck = false;
	let potCheck = false;
	let defPieces = getPieces(state, color);
	let attPieces = getPieces(state, oppColor(color));
	let kingCoords = [];
	for (let pi=0; pi < 16; pi++) {
		if (defPieces[pi].captured==-1 && defPieces[pi].waves() == "K") {
			kingCoords = [defPieces[pi].r,defPieces[pi].c];
			break;
		}
	} 
	let attackerCoords = [];
	if (kingCoords.length > 0) {
		// There is a collapsed king, so look for auto check
		for (let pi=0; pi < 16; pi++) {
			let attacker = attPieces[pi];
			if (attacker.captured > -1) {continue}
			if (attacksKnownKing(state, attacker, kingCoords)) {
				attackerCoords.push(attacker.coords());
			}
		}
		if (attackerCoords.length > 0) {
			autoCheck = true;
			return { autoCheck, potCheck, kingCoords, attackerCoords };
		} else {
			// For auto check, only return anything if there are attackers
			return { autoCheck, potCheck, kingCoords: [], attackerCoords: [] };
		}
		
	} else {

		// If no auto check, then check if the defender of potential check has moved the potential king out of the way ...
		// of the potential attackers.
		if (state.pcKing == -1) {
			return { autoCheck, potCheck, kingCoords: [], attackerCoords: [] };
		}
		if (state.pcColor != color) {
			return { autoCheck, potCheck, kingCoords: [], attackerCoords: [] };
		}
		let defKing = defPieces[state.pcKing];
		if (!defKing.waves().includes("K")) {
			return { autoCheck, potCheck, kingCoords: [], attackerCoords: [] };
		}
		kingCoords = [defKing.r,defKing.c];
		let attacker;
		for (let pi=0; pi < 16; pi++) {
			// Loop through the attacking pieces and see if it is unambiguously attacking the potential king.
			attacker = attPieces[pi];
			if (attacker.captured > -1) {continue}
			if (surelyAttacksPossibleKing(state, attacker, kingCoords)) {
				attackerCoords.push(attacker.coords());
			}
		}
		if (attackerCoords.length > 0) {
			potCheck = true;
		}
		// even if no attackers exist, still return the kingCoords
		return { autoCheck, potCheck, kingCoords, attackerCoords };
		
	}
}

// The opponent's pieces that could still be the king and that at least one of the side to move's
// pieces could reach: the candidates for declaring a potential check. Returns a list of [r,c].
/** @param {GameState} state */
function findPotentialKings(state) {
	let pieces = getPieces(state, state.turnColor);
	let kings = [];
	for (let r = 0; r < 8; r++) {
		for (let c = 0; c < 8; c++) {
			let target = state.board[r][c];
			if (target === null) {continue};
			if (target.color == state.turnColor) {continue};
			if (!target.waves().includes("K")) {continue};
			for (const piece of pieces) {
				if (piece.captured > -1) {continue}
				if (couldAttackPossibleKing(state, piece, [r,c])) {
					kings.push([r,c]);
					break;
				}
			}
		}
	}
	return kings;
}

// Once a potential-check king has been chosen (state.pcKing), the side to move's pieces that could
// attack it. Returns a list of [r,c].
/** @param {GameState} state */
function findPCAttackers(state) {
	let defKing = defPiece(state, state.pcKing);
	let attackers = [];
	for (const piece of getPieces(state, state.turnColor)) {
		if (piece.captured > -1) {continue}
		if (couldAttackPossibleKing(state, piece, defKing.coords())) {
			attackers.push([piece.r,piece.c]);
		}
	}
	return attackers;
}

export { findChecks, findPotentialKings, findPCAttackers, couldAttackPossibleKing, surelyAttacksPossibleKing };
