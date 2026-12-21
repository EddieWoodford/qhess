"use strict";

// The computer opponent's search: which turn to play. Negamax with alpha-beta pruning, iterative deepening and a
// table of positions already searched (keyed by positionKey). Pure engine code; no page code. Never changes the
// state it is given (legalTurns plays every turn on a copy).
//
// Potential checks are only searched late in the game (see isLate): early on there are so many possible kings that
// listing them makes a position cost ~60 times as much. Then the computer's own turns include each attacker alone
// and every attacker; the opponent's only every attacker. The computer always passes on Black's move 0.

import { legalTurns, eachLegalTurn, blankMove } from "../turns.js";
import { getPieces, oppColor, cloneState } from "../state.js";
import { applyMove } from "../game.js";
import { positionKey } from "../position-hash.js";
import { evaluate } from "./evaluate.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../turns.js").Turn} Turn */
/** @typedef {import("../../shared/protocol.js").Move} Move */
/** @typedef {{ depth: number, timeMs?: number, randomness: number, quiescence?: number }} Level */

// A mate is worth this, less the plies it takes (so a nearer mate scores higher)
const MATE = 100000;
const INFINITY = 1e9;

// depth: plies to search to (iteratively deepening up to it); timeMs: stop deepening after this long (the depth
// reached so far is kept); randomness: play any turn scoring within this many centipawns of the best, at random;
// quiescence: when the search ends on a capture, follow up to this many plies of recaptures on that square (so
// that a capture isn't scored without its recapture)
/** @type {Record<string, Level>} */
const LEVELS = {
	easy: { depth: 1, randomness: 150 },
	medium: { depth: 2, randomness: 0 },
	hard: { depth: 8, timeMs: 3000, randomness: 0, quiescence: 4 },
};

// "Late": the side to move declares potential checks only once the opponent has at most this many pieces that
// could be the king, or there are at most this many pieces on the board
const LATE_POSSIBLE_KINGS = 3;
const LATE_PIECES = 6;
const KING_BIT = 1 << 15;

// Bounds on what a Searcher remembers (cleared when reached)
const TABLE_SIZE = 1000000;
const TURN_LISTS_SIZE = 2000;

// Late move reductions: with at least this many plies left, turns after the first few that capture nothing
// (and not in check) are first searched a ply shallower
const REDUCE_FROM_DEPTH = 3;
const REDUCE_AFTER = 3;

// The table's score kinds: exact, or only a lower or upper bound (the search was cut off)
const EXACT = 0, LOWER = 1, UPPER = 2;

// Thrown to stop a search that has run out of time
const STOP = Symbol("stop");

// Is it late enough in the game for the side to move to declare potential checks?
/** @param {GameState} state */
function isLate(state) {
	let possibleKings = 0;
	let onBoard = 0;
	for (const piece of getPieces(state, oppColor(state.turnColor))) {
		if (piece.captured > -1) { continue; }
		onBoard++;
		if (piece.activeBits() & KING_BIT) { possibleKings++; }
	}
	for (const piece of getPieces(state, state.turnColor)) {
		if (piece.captured == -1) { onBoard++; }
	}
	return possibleKings <= LATE_POSSIBLE_KINGS || onBoard <= LATE_PIECES;
}

// The square `turn` (from `state`) captured on, or null if it captured nothing (en passant counts as nothing:
// nothing can recapture on its square)
/** @param {GameState} state @param {Turn} turn */
function capturedSquare(state, turn) {
	const to = turn.move.to;
	return to && state.board[to[0]][to[1]] !== null ? to : null;
}

// Shuffle a list (a copy), so that turns that score the same are played in no fixed order
function shuffled(list, rng) {
	const out = list.slice();
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

// A search that remembers what it has found between turns (the table of positions, and the turns of positions
// near the root), for one side: make one per computer opponent.
class Searcher {
	constructor() {
		/** @type {Map<number, { depth: number, score: number, kind: number, best: { key: number, move: Move } | undefined }>} */
		this.table = new Map();
		/** @type {Map<number, Turn[]>} */
		this.turnLists = new Map();
		/** @type {GameState["turnColor"] | null} */
		this.color = null; // the computer's side
		/** @type {{ key: number, move: Move }[][]} */
		this.killers = []; // for each ply, the last two turns that cut the search off there
		this.nodes = 0;
		/** @type {number | null} */
		this.deadline = null;
		this.quiescence = 0; // the level's
	}

	// The turn to play for the side to move at `level` (a LEVELS name or a Level), as
	// { move, score, depth, nodes, ms }: score in centipawns for the computer (MATE - n: it mates in n plies),
	// depth the plies searched. null if the game is over. rng: random numbers in [0, 1), for tie-breaks and Easy.
	/** @param {GameState} state @param {string | Level} level @returns {{ move: Move, score: number, depth: number, nodes: number, ms: number } | null} */
	chooseTurn(state, level, rng = Math.random) {
		const start = performance.now();
		const { depth: maxDepth, timeMs, randomness, quiescence = 0 } = typeof level == "string" ? LEVELS[level] : level;
		this.quiescence = quiescence;
		if (state.result) { return null; }
		if (state.turnNumber == 0) {
			return { move: blankMove(), score: 0, depth: 0, nodes: 0, ms: 0 }; // always pass on move 0
		}
		if (this.color != state.turnColor) {
			// Its turn lists depend on whose side it's on (who declares potential checks how)
			this.table.clear();
			this.turnLists.clear();
			this.color = state.turnColor;
		}
		this.nodes = 0;
		this.deadline = null;
		this.killers = [];
		const turns = shuffled(this.turnsOf(state, positionKey(state), Infinity), rng);
		if (turns.length == 0) { return null; }

		/** @type {{ turn: Turn, score: number }[]} */
		let scored = turns.map(turn => ({ turn, score: 0 }));
		let depth = 0;
		for (let d = 1; d <= maxDepth; d++) {
			// The first depth always finishes, so there is always a turn to play
			this.deadline = timeMs !== undefined && d > 1 ? start + timeMs : null;
			try {
				scored = this.searchRoot(state, scored.map(s => s.turn), d, randomness > 0);
				depth = d;
			} catch (err) {
				if (err !== STOP) { throw err; }
				break;
			}
			if (Math.abs(scored[0].score) >= MATE - maxDepth) { break; } // a mate is found: no need to look deeper
			if (this.deadline !== null && performance.now() > this.deadline) { break; }
		}
		const best = scored[0].score;
		const candidates = scored.filter(s => s.score >= best - randomness);
		const chosen = candidates[Math.floor(rng() * candidates.length)];
		return { move: chosen.turn.move, score: chosen.score, depth, nodes: this.nodes, ms: performance.now() - start };
	}

	// Score every root turn to `depth` plies, best first (ties in the order given). exact: every score exact
	// (a full window for each), else only the best's: the rest are just known not to be better.
	/** @param {GameState} state @param {Turn[]} turns @param {number} depth @param {boolean} exact */
	searchRoot(state, turns, depth, exact) {
		let alpha = -INFINITY;
		const scored = [];
		for (const turn of turns) {
			const score = -this.negamax(turn.after, turn.key, depth - 1, -INFINITY, exact ? INFINITY : -alpha, 1,
				capturedSquare(state, turn));
			scored.push({ turn, score });
			alpha = Math.max(alpha, score);
		}
		// Stable: of equal scores, the earlier (the previous depth's better, or the shuffled order) stays first
		return scored.sort((a, b) => b.score - a.score);
	}

	// The score of `state` (whose positionKey is `key`) for its side to move, searched `depth` plies deeper,
	// between alpha and beta (outside them only a bound). ply: how far from the root. captured: the square the turn
	// into `state` captured on, or null (for the quiescence at depth 0).
	/** @param {GameState} state @param {number} key @param {number} depth @param {number} alpha @param {number} beta @param {number} ply @param {number[] | null} [captured] @returns {number} */
	negamax(state, key, depth, alpha, beta, ply, captured = null) {
		this.countNode();
		const entry = this.table.get(key);
		if (entry && entry.depth >= depth) {
			if (entry.kind == EXACT) { return entry.score; }
			if (entry.kind == LOWER) { alpha = Math.max(alpha, entry.score); }
			if (entry.kind == UPPER) { beta = Math.min(beta, entry.score); }
			if (alpha >= beta) { return entry.score; }
		}
		if (depth == 0) {
			return captured === null ? evaluate(state) : this.quiesce(state, alpha, beta, this.quiescence, captured);
		}
		// Near the root, every turn (remembered), best first by the evaluation. A ply from the end, one at a time,
		// as the first good enough one often ends the search here.
		const turns = depth >= 2 || this.turnLists.has(key)
			? this.ordered(this.turnsOf(state, key, depth), entry?.best?.key, ply)
			: this.lazyTurns(state, entry?.best?.move, ply);
		const alphaBefore = alpha;
		let best = -INFINITY;
		/** @type {{ key: number, move: Move } | undefined} */
		let bestTurn;
		const inCheck = state.autoCheck || state.potCheck;
		let tried = 0;
		for (const turn of turns) {
			const captured = capturedSquare(state, turn);
			let score;
			if (depth >= REDUCE_FROM_DEPTH && tried >= REDUCE_AFTER && captured === null && !inCheck) {
				// Late move reduction: a quiet turn this far down the order is probably no better than those before it.
				// Look one ply shallower, only asking whether it beats alpha; search it fully only if it does.
				score = -this.negamax(turn.after, turn.key, depth - 2, -alpha - 1, -alpha, ply + 1, null);
				if (score > alpha) {
					score = -this.negamax(turn.after, turn.key, depth - 1, -beta, -alpha, ply + 1, null);
				}
			} else {
				score = -this.negamax(turn.after, turn.key, depth - 1, -beta, -alpha, ply + 1, captured);
			}
			tried++;
			if (score > best) {
				best = score;
				bestTurn = { key: turn.key, move: turn.move };
			}
			alpha = Math.max(alpha, best);
			if (alpha >= beta) {
				// Remember the turn that cut this off, to try early at the same ply elsewhere
				const killers = (this.killers[ply] ??= []);
				if (killers[0]?.key !== turn.key) {
					killers.unshift({ key: turn.key, move: turn.move });
					killers.length = Math.min(killers.length, 2);
				}
				break;
			}
		}
		if (tried == 0) {
			// The game is over: mate if in check (automatic or potential), else stalemate
			return inCheck ? -(MATE - ply) : 0;
		}
		if (this.table.size >= TABLE_SIZE) { this.table.clear(); }
		this.table.set(key, { depth, score: best,
			kind: best <= alphaBefore ? UPPER : best >= beta ? LOWER : EXACT, best: bestTurn });
		return best;
	}

	// Count a position searched, and stop if out of time
	countNode() {
		this.nodes++;
		if (this.deadline !== null && (this.nodes & 63) == 0 && performance.now() > this.deadline) {
			throw STOP;
		}
	}

	// The score of `state` for its side to move once the recaptures on `square` are played out, up to `left` plies
	// of them: the side to move may stand on the evaluation, or recapture.
	/** @param {GameState} state @param {number} alpha @param {number} beta @param {number} left @param {number[]} square @returns {number} */
	quiesce(state, alpha, beta, left, square) {
		this.countNode();
		const standing = evaluate(state);
		if (left == 0 || standing >= beta) { return standing; }
		alpha = Math.max(alpha, standing);
		let best = standing;
		for (const turn of legalTurns(state, { capturesOnly: square, results: false })) {
			const score = -this.quiesce(turn.after, -beta, -alpha, left - 1, square);
			best = Math.max(best, score);
			alpha = Math.max(alpha, best);
			if (alpha >= beta) { break; }
		}
		return best;
	}

	// The legal turns of `state` (positionKey `key`), as the search plays them. Remembered for positions with at
	// least two plies still to search, which deepening comes back to (leaves would take too much memory).
	/** @param {GameState} state @param {number} key @param {number} depth @returns {Turn[]} */
	turnsOf(state, key, depth) {
		let turns = this.turnLists.get(key);
		if (turns === undefined) {
			turns = legalTurns(state, { potentialChecks: this.potentialChecks(state), results: false });
			if (depth >= 2) {
				if (this.turnLists.size >= TURN_LISTS_SIZE) { this.turnLists.clear(); }
				this.turnLists.set(key, turns);
			}
		}
		return turns;
	}

	// Which potential checks the side to move may declare in the search (legalTurns' potentialChecks)
	/** @param {GameState} state @returns {boolean | "all"} */
	potentialChecks(state) {
		return !isLate(state) ? false : state.turnColor == this.color ? true : "all";
	}

	// The legal turns of `state`, worked out one at a time: first `best` (the table's best turn for it, if any)
	// and this ply's killers, if legal here, then the captures, then the rest
	/** @param {GameState} state @param {Move | undefined} best @param {number} ply @returns {Generator<Turn>} */
	*lazyTurns(state, best, ply) {
		const potentialChecks = this.potentialChecks(state);
		const tried = new Set();
		for (const move of [best, ...(this.killers[ply] ?? []).map(k => k.move)]) {
			if (!move || (move.pcKing && !potentialChecks)) { continue; }
			const after = cloneState(state);
			if (!applyMove(after, move, { result: false }).ok) { continue; }
			const key = positionKey(after);
			if (tried.has(key)) { continue; }
			tried.add(key);
			yield { move, after, key };
		}
		yield* eachLegalTurn(state, { potentialChecks, results: false, capturesFirst: true }, tried);
	}

	// The turns in the order to search them: the table's best for this position, then the killers at this ply,
	// then the rest by how good the position after them looks to the side making them
	/** @param {Turn[]} turns @param {number | undefined} best @param {number} ply */
	ordered(turns, best, ply) {
		const killers = this.killers[ply] ?? [];
		const rank = turn => turn.key === best ? INFINITY : killers.some(k => k.key === turn.key) ? MATE : -evaluate(turn.after);
		return turns.map(turn => ({ turn, rank: rank(turn) })).sort((a, b) => b.rank - a.rank).map(r => r.turn);
	}
}

export { Searcher, LEVELS, MATE, isLate };
