"use strict";

// The opening book: turns for the first moves of the game, searched deeper beforehand (tools/build-book.js) than
// the computer can in its time during a game. The Expert level plays from it (search.js LEVELS book), searching
// as usual once the game leaves it.
//
// The book is in book-data.js (loaded only when a level needs it: loadBook). For each position it has (by
// canonicalKey), the best few turns from it, each as the canonicalKey of the position after it and its score in
// centipawns for the side making it:
//   export default { depth, exact, positions: { "<key in base 36>": "<key after>:<score>,<key after>:<score>…" },
//     replies: { "<key>": "<key after>,<key after>…" } }
// depth: the plies each position was searched to; exact: how many of its best turns were scored (search.js
// Level exact). The scores are carried back up the book when it is read (readBook): a turn into a position the
// book also has scores as the best turn from there does, so the first moves are in effect searched deeper still.
// replies: for a position where the opponent of the side the book plays for is to move, the positions after their
// turns that the book has (an answer to). A turn into it scores no better than the worst of those.
//
// Positions are stored once for a position and its mirror image (files a-h flipped): at the start every piece
// could be anything, so the two play the same, and the book covers both.

import { cloneState } from "../state.js";
import { legalTurns } from "../turns.js";
import { positionKey } from "../position-hash.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("./search.js").Choice} Choice */
/** @typedef {{ depth: number, positions: Map<number, { key: number, score: number }[]> }} Book */
/** @typedef {{ depth: number, exact: number, positions: Record<string, string>, replies?: Record<string, string> }} BookData */

// The computer plays any of a position's book turns scoring within this many centipawns of the best, at random
const BOOK_MARGIN = 30;

const BISHOP_BITS = 3 << 12;
// Identity bits with the two bishops' swapped: a bishop on light squares is on dark ones in the mirror image
const swapBishops = bits => (bits & ~BISHOP_BITS) | ((bits >> 1) & (1 << 12)) | ((bits << 1) & (1 << 13));
// A piece's place in its side's list in the mirror image: that of the piece starting on the mirrored square
const mirrorIndex = i => (i & ~7) | (7 - (i & 7));

// A copy of `state` with the board's files flipped (a <-> h)
/** @param {GameState} state @returns {GameState} */
function mirrorFiles(state) {
	const s = cloneState(state);
	for (const color of /** @type {const} */ (["w", "b"])) {
		const pieces = [];
		for (const p of s.pieces[color]) {
			p.c = 7 - p.c;
			p.i = mirrorIndex(p.i);
			p.optionBits = swapBishops(p.optionBits);
			p.promotedBits = swapBishops(p.promotedBits);
			pieces[p.i] = p;
		}
		s.pieces[color] = pieces;
	}
	s.board = s.board.map(row => row.slice().reverse());
	if (s.epCoords.length) { s.epCoords = [s.epCoords[0], 7 - s.epCoords[1]]; }
	if (s.pcKing >= 0) { s.pcKing = mirrorIndex(s.pcKing); }
	return s;
}

// The key the book has `state` under: the smaller positionKey of it and its mirror image
/** @param {GameState} state */
function canonicalKey(state) {
	return Math.min(positionKey(state), positionKey(mirrorFiles(state)));
}

// The book from its data (book-data.js's), with each turn's score carried back up from the positions after it
/** @param {BookData} data @returns {Book} */
function readBook(data) {
	/** @type {Map<number, { key: number, score: number }[]>} */
	const raw = new Map();
	for (const [key, turns] of Object.entries(data.positions)) {
		raw.set(parseInt(key, 36), turns.split(",").map(turn => {
			const [after, score] = turn.split(":");
			return { key: parseInt(after, 36), score: Number(score) };
		}));
	}
	const replies = new Map(Object.entries(data.replies ?? {})
		.map(([key, after]) => [parseInt(key, 36), after.split(",").map(k => parseInt(k, 36))]));
	// The score of a book position for its side to move: its best turn's, with the turns into book positions scored
	// from there. (A turn back into a position on the way there, which can't be scored yet, keeps its own score.)
	/** @type {Map<number, number>} */
	const value = new Map();
	const visiting = new Set();
	const turnScore = turn => {
		if (visiting.has(turn.key)) { return turn.score; }
		let score = raw.has(turn.key) ? -valueOf(turn.key) : turn.score;
		for (const reply of replies.get(turn.key) ?? []) {
			if (raw.has(reply) && !visiting.has(reply)) { score = Math.min(score, valueOf(reply)); }
		}
		return score;
	};
	const valueOf = key => {
		let v = value.get(key);
		if (v === undefined) {
			visiting.add(key);
			v = Math.max(...(raw.get(key) ?? []).map(turnScore));
			visiting.delete(key);
			value.set(key, v);
		}
		return v;
	};
	const positions = new Map();
	for (const [key, turns] of raw) {
		visiting.add(key);
		positions.set(key, turns.map(turn => ({ key: turn.key, score: turnScore(turn) })));
		visiting.delete(key);
	}
	return { depth: data.depth, positions };
}

// The book's turn for `state`, as a search's Choice (depth: the book's), or null if the book doesn't have the
// position: any of its turns within BOOK_MARGIN of the best, at random
/** @param {Book} book @param {GameState} state @param {() => number} rng @returns {Choice | null} */
function bookChoice(book, state, rng) {
	const turns = book.positions.get(canonicalKey(state));
	if (!turns || turns.length == 0) { return null; }
	const best = Math.max(...turns.map(t => t.score));
	const scores = new Map(turns.filter(t => t.score >= best - BOOK_MARGIN).map(t => [t.key, t.score]));
	const candidates = legalTurns(state, { potentialChecks: false, results: false })
		.map(turn => ({ turn, score: scores.get(canonicalKey(turn.after)) }))
		.filter(c => c.score !== undefined);
	if (candidates.length == 0) { return null; } // (a book from other rules: search instead)
	const chosen = candidates[Math.floor(rng() * candidates.length)];
	return { move: chosen.turn.move, score: /** @type {number} */ (chosen.score), depth: book.depth, nodes: 0, work: 0,
		book: true };
}

// Load the book (book-data.js)
/** @returns {Promise<Book>} */
async function loadBook() {
	const data = await import(new URL("./book-data.js", import.meta.url).href);
	return readBook(data.default);
}

export { BOOK_MARGIN, mirrorFiles, canonicalKey, readBook, bookChoice, loadBook };
