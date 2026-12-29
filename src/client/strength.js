"use strict";

// The game record played through: the position it ends at, and who was ahead after each ply.
// Who is ahead, for the bar beside the board (computer-view.js) and the chart by the move history (history-view.js).

import { MATE } from "../engine/ai/search.js";
import { evaluate } from "../engine/ai/evaluate.js";
import { applyMove } from "../engine/game.js";
import { parseMoveText } from "../engine/notation.js";
import { createInitialState } from "../engine/state.js";
/** @typedef {import("../engine/state.js").GameState} GameState */

// How far ahead White is in a position, in centipawns (MATE: it has won): a quick evaluation, with no looking ahead
/** @param {GameState} state */
function positionLead(state) {
	if (state.result) {
		return state.result == "stalemate" ? 0 : state.turnColor == "w" ? -MATE : MATE; // (the side to move lost)
	}
	const score = evaluate(state, true); // (Expert's scoring, whatever the level)
	return state.turnColor == "w" ? score : -score;
}

// Whether a lead is a mate: the game is won, or will be
/** @param {number} lead */
const isMate = lead => Math.abs(lead) >= MATE - 1000;

// White's share of the bar, in %: half when even, 68 when White is 3 pawns ahead, and all of it only for a mate
/** @param {number} lead */
function whiteShare(lead) {
	if (isMate(lead)) { return lead > 0 ? 100 : 0; }
	return Math.min(97, Math.max(3, 100 / (1 + Math.exp(-lead / 400))));
}

// A game record played through: White's share after each ply, and the position it ends at. The last record's are
// kept, so a record that goes on from it only has its new plies played.
/** @type {{ plies: string[], shares: number[], state: GameState }} */
let known = { plies: [], shares: [], state: createInitialState() };
/** @param {string[]} record */
function playThrough(record) {
	if (!known.plies.every((ply, i) => ply == record[i])) {
		known = { plies: [], shares: [], state: createInitialState() };
	}
	for (const ply of record.slice(known.plies.length)) {
		applyMove(known.state, parseMoveText(ply)); // (a record's plies have all been played before)
		known.plies.push(ply);
		known.shares.push(whiteShare(positionLead(known.state)));
	}
	return known;
}

// White's share after each ply of a game record
/** @param {string[]} record */
const recordShares = record => playThrough(record).shares;

// The position a game record ends at (to read only)
/** @param {string[]} record */
const finalPosition = record => playThrough(record).state;

export { positionLead, isMate, whiteShare, recordShares, finalPosition };
