"use strict";

// The computer's turn in a rated game (server/bots.js): it depends only on the moves so far, the level and a seed, so
// that it can be worked out again, here or in a browser, to check it. So each turn has a Searcher of its own, that
// remembers nothing of the turns before; the whole search is done at once (a search with a work limit in slices does a
// little less: search.js SearchJob); and its random numbers come from the seed.

import { createInitialState } from "../state.js";
import { applyMove } from "../game.js";
import { Searcher, LEVELS } from "./search.js";
/** @typedef {import("../../shared/protocol.js").Move} Move */

// Random numbers in [0, 1) from a text: the same ones for the same text, in any browser (whole-number arithmetic only).
// The text is hashed (FNV-1a) into the state of a small generator (mulberry32).
/** @param {string} text @returns {() => number} */
function seededRandom(text) {
	let state = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) { state = Math.imul(state ^ text.charCodeAt(i), 0x01000193); }
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// The turn the computer plays at `level` after `moves`, or null if the game is over. seed: this game's. book: the opening
// book (book.js loadBook), for the levels that use one.
/** @param {Move[]} moves @param {string} level @param {string} seed @param {import("./book.js").Book | null} book @returns {Move | null} */
function seededTurn(moves, level, seed, book) {
	const state = createInitialState();
	for (const move of moves) {
		if (!applyMove(state, move).ok) { throw new Error("The game's moves can't be played"); }
	}
	const searcher = new Searcher();
	searcher.book = book;
	return searcher.chooseTurn(state, level, seededRandom(seed + ":" + moves.length))?.move ?? null;
}

/** @param {string} level */
const usesBook = level => LEVELS[level].book === true;

export { seededRandom, seededTurn, usesBook };
