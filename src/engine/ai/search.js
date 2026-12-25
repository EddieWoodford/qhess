"use strict";

// The computer opponent's search: which turn to play. Negamax with alpha-beta pruning, iterative deepening and a
// table of positions already searched (keyed by positionKey). Pure engine code; no page code. Never changes the
// state it is given (legalTurns plays every turn on a copy).
//
// Potential checks are only searched late in the game (see isLate): early on there are so many possible kings that
// listing them makes a position cost ~60 times as much. Then the computer's own turns include each attacker alone
// and every attacker; the opponent's only every attacker. The computer always passes on Black's move 0.

import { legalTurns, eachLegalTurn, blankMove, onePromotionAway } from "../turns.js";
import { getPieces, oppColor, cloneState, copiesMade } from "../state.js";
import { applyMove } from "../game.js";
import { positionKey } from "../position-hash.js";
import { evaluate, valueOfBits, materialLead, WINNING } from "./evaluate.js";
import { getMoveDestinations } from "../castling.js";
import { getPotentialMoves, squaresLooked } from "../moves.js";
import { bookChoice } from "./book.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../turns.js").Turn} Turn */
/** @typedef {import("../../shared/protocol.js").Move} Move */
/** @typedef {import("./book.js").Book} Book */
/** @typedef {{ depth: number, work?: number, nodes?: number, randomness: number, quiescence?: number, exact?: number, book?: boolean, freedom?: boolean }} Level */

// A mate is worth this, less the plies it takes (so a nearer mate scores higher)
const MATE = 100000;
const INFINITY = 1e9;

// depth: plies to search to (iteratively deepening up to it; 0: no search, every turn is as good); work: stop
// deepening after this much (the depth reached so far is kept; the first always finishes). Work is
// copies of the position made to try a turn on (state.js copiesMade), plus the squares looked at to find moves
// (moves.js squaresLooked), SQUARES_A_COPY of them counting as a copy: not time, so that a level is as strong on a
// slow or busy computer, only slower. This keeps a steady pace through a game, within about 6%: 57,000 a second on a
// 2018 laptop. (By copies alone, open boards were up to 4 times as slow.)
// nodes: likewise, after searching this many positions (only for tools/reveal-tests.js, whose saved games were
// played so); randomness: play any turn scoring within this many centipawns of the best, at random;
// quiescence: where the search ends, follow up to this many plies of captures anywhere (so that a capture isn't
// scored without its recapture, nor a position with a piece left hanging as if it were safe); exact: how many of
// the best root turns get an exact score (default 1, or all with randomness; the rest only "no better than
// those"); book: play from the Searcher's opening book (book.js) where it has the position; freedom: score positions
// by what the pieces could still be (evaluate.js)
//
// The five main levels, then those in between them: weaker versions of one, by more randomness or less work. (Add new
// ones at the end: tools/ai-match.js takes its games' random numbers from the order.)
const EASY = { depth: 1, randomness: 150 };
const MEDIUM = { depth: 2, randomness: 0 };
const HARD = { depth: 8, work: 200000, randomness: 0, quiescence: 4 };
const EXPERT = { depth: 8, work: 350000, randomness: 0, quiescence: 4, book: true, freedom: true };
/** @type {Record<string, Level>} */
const LEVELS = {
	random: { depth: 0, randomness: Infinity },
	easy: EASY,
	medium: MEDIUM,
	hard: HARD,
	expert: EXPERT,
	"easy-50": { ...EASY, randomness: 50 },
	"medium-400": { ...MEDIUM, randomness: 400 },
	"medium-150": { ...MEDIUM, randomness: 150 },
	"hard-3k": { ...HARD, work: 3000 },
	"hard-12k": { ...HARD, work: 12000 },
	"hard-35k": { ...HARD, work: 35000 },
	"hard-80k": { ...HARD, work: 80000 },
	"expert-140k": { ...EXPERT, work: 140000 },
};

// "Late": the side to move declares potential checks only once the opponent has at most this many pieces that
// could be the king, or there are at most this many pieces on the board
const LATE_POSSIBLE_KINGS = 3;
const LATE_PIECES = 6;
// ...or, for a side at least WINNING ahead in material, once the opponent has at most this many: potential checks
// are how it hunts down a hidden king (each makes the opponent move it or say it isn't the king), and without them
// a won game goes on for ever
const HUNT_POSSIBLE_KINGS = 6;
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

// Thrown to stop a search that has used up its work
const STOP = Symbol("stop");

// Quiescence leaves out a capture that would still leave the score this far below alpha (what a capture can gain
// besides the piece: finding out pieces' identities, a promotion's worth isn't counted)
const DELTA_MARGIN = 200;

// A capture (`turn`, of the piece worth `worth` on `square`) that loses material: the capturing piece, as it is
// once it has moved, is worth more than its victim and the opponent could take it back. Quiescence leaves these
// out, so that an exchange ends where it would stop paying rather than wherever the plies run out. Promotions
// and en passant (where the capturing piece doesn't land on the victim's square) are always kept.
/** @param {Turn} turn @param {number[]} square @param {number} worth */
function losingCapture(turn, square, worth) {
	if (turn.move.promotion) { return false; }
	const after = turn.after;
	const attacker = after.board[square[0]][square[1]];
	if (!attacker || valueOfBits(attacker.activeBits()) <= worth) { return false; }
	const [r, c] = square;
	for (const piece of getPieces(after, after.turnColor)) {
		if (piece.captured > -1) { continue; }
		// Only a piece in line with the square, or a knight's jump away, could take back (most can't: skip them)
		const dr = Math.abs(piece.r - r), dc = Math.abs(piece.c - c);
		if (dr != 0 && dc != 0 && dr != dc && dr * dc != 2) { continue; }
		if (getPotentialMoves(after, piece.coords()).some(([mr, mc]) => mr == r && mc == c)) { return true; }
	}
	return false;
}

// Check extension (levels with quiescence): where the search ends with the side to move in automatic check (a
// known king attacked), it looks a ply further instead, as a check is no capture and quiescence alone would miss
// what follows (a knight fork: check, the king moves, the knight takes). Not beyond this ply, so that a run of
// checks can't go on deepening.
const CHECK_EXTENSION_PLY = 16;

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
	return possibleKings <= LATE_POSSIBLE_KINGS || onBoard <= LATE_PIECES
		|| (possibleKings <= HUNT_POSSIBLE_KINGS && materialLead(state) >= WINNING);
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

// rating: the score to show the player (steadyRating); without it, score
/** @typedef {{ move: Move, score: number, rating?: number, depth: number, nodes: number, work: number, book?: boolean }} Choice */

// Scores swing with the depth, by a pawn or more, as whoever moves last in the line looks better off: so for showing
// who is ahead, the average of the last two depths' best scores. A mate is no such swing: then the last one's.
/** @param {number} score @param {number | null} before  the depth before's, if any */
function steadyRating(score, before) {
	const mate = s => Math.abs(s) >= MATE - 1000;
	return before === null || mate(score) || mate(before) ? score : (score + before) / 2;
}

// The work done so far (see Level work)
const SQUARES_A_COPY = 256; // (a power of 2, so that sums and differences of work are exact)
const workDone = () => copiesMade + squaresLooked / SQUARES_A_COPY;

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
		// STOP once workDone() or nodes reaches these (set by a SearchJob)
		this.workLimit = Infinity;
		this.nodeLimit = Infinity;
		this.quiescence = 0; // the level's
		this.freedom = false; // likewise
		/** @type {Book | null} */
		this.book = null; // the opening book, for levels that use one (whoever makes the Searcher loads it)
	}

	// The turn to play for the side to move at `level` (a LEVELS name or a Level), as
	// { move, score, depth, nodes, work }: score in centipawns for the computer (MATE - n: it mates in n plies),
	// depth the plies searched. null if the game is over. rng: random numbers in [0, 1), for tie-breaks and Easy.
	// All at once: see SearchJob to search a slice at a time.
	/** @param {GameState} state @param {string | Level} level @returns {Choice | null} */
	chooseTurn(state, level, rng = Math.random) {
		const job = new SearchJob(this, state, level, rng);
		let choice;
		while ((choice = job.step(Infinity)) === undefined) { /* until done */ }
		return choice;
	}

	// Get ready to search for `state`'s side to move: what it remembers depends on whose side it's on (who declares
	// potential checks how), and on how the level scores positions
	/** @param {GameState} state */
	startSearch(state, freedom = false) {
		if (this.color != state.turnColor || this.freedom != freedom) {
			this.table.clear();
			this.turnLists.clear();
			this.color = state.turnColor;
			this.freedom = freedom;
		}
		this.nodes = 0;
		this.workLimit = Infinity;
		this.nodeLimit = Infinity;
		this.killers = [];
	}

	// The score of `state` (whose positionKey is `key`) for its side to move, searched `depth` plies deeper,
	// between alpha and beta (outside them only a bound). ply: how far from the root.
	/** @param {GameState} state @param {number} key @param {number} depth @param {number} alpha @param {number} beta @param {number} ply @returns {number} */
	negamax(state, key, depth, alpha, beta, ply) {
		this.countNode();
		if (depth == 0 && state.autoCheck && this.quiescence > 0 && ply < CHECK_EXTENSION_PLY) {
			depth = 1; // check extension: a line that ends in check is searched a ply further (see the constant)
		}
		const entry = this.table.get(key);
		if (entry && entry.depth >= depth) {
			if (entry.kind == EXACT) { return entry.score; }
			if (entry.kind == LOWER) { alpha = Math.max(alpha, entry.score); }
			if (entry.kind == UPPER) { beta = Math.min(beta, entry.score); }
			if (alpha >= beta) { return entry.score; }
		}
		if (depth == 0) {
			return this.quiesce(state, alpha, beta, this.quiescence);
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
				score = -this.negamax(turn.after, turn.key, depth - 2, -alpha - 1, -alpha, ply + 1);
				if (score > alpha) {
					score = -this.negamax(turn.after, turn.key, depth - 1, -beta, -alpha, ply + 1);
				}
			} else {
				score = -this.negamax(turn.after, turn.key, depth - 1, -beta, -alpha, ply + 1);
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

	// Count a position searched, and stop if the work is used up
	countNode() {
		this.nodes++;
		if (workDone() >= this.workLimit || this.nodes >= this.nodeLimit) { throw STOP; }
	}

	// The score of `state` for its side to move once the captures and promotions are played out, up to `left` plies
	// of them: the side to move may stand on the evaluation, promote, or capture: the most valuable pieces first, each worked out only when
	// it's reached, and none that couldn't lift the score to alpha even with DELTA_MARGIN to spare, nor any that
	// loses material (losingCapture).
	/** @param {GameState} state @param {number} alpha @param {number} beta @param {number} left @returns {number} */
	quiesce(state, alpha, beta, left) {
		this.countNode();
		const standing = evaluate(state, this.freedom);
		if (left == 0 || standing >= beta) { return standing; }
		alpha = Math.max(alpha, standing);
		let best = standing;
		if (state.turnNumber == 0) { return best; }
		// For each square the side to move's pieces could move to, which of them (the captures are only tried, and
		// played, victim by victim)
		/** @type {Map<number, Set<number>>} */
		const reached = new Map();
		let promoting = false;
		for (const piece of getPieces(state, state.turnColor)) {
			if (piece.captured > -1) { continue; }
			if (onePromotionAway(piece)) { promoting = true; }
			for (const [r, c] of getMoveDestinations(state, piece.coords())) {
				let movers = reached.get(r * 8 + c);
				if (!movers) { reached.set(r * 8 + c, movers = new Set()); }
				movers.add(piece.r * 8 + piece.c);
			}
		}
		// Promotions (onto an empty square: onto a piece they're captures, below)
		if (promoting) {
			for (const turn of eachLegalTurn(state, { promotionsOnly: true, results: false })) {
				const score = -this.quiesce(turn.after, -beta, -alpha, left - 1);
				best = Math.max(best, score);
				alpha = Math.max(alpha, best);
				if (alpha >= beta) { return best; }
			}
		}
		const victims = getPieces(state, oppColor(state.turnColor))
			.filter(piece => piece.captured == -1 && reached.has(piece.r * 8 + piece.c))
			.map(piece => ({ square: piece.coords(), worth: valueOfBits(piece.activeBits()) }))
			.sort((a, b) => b.worth - a.worth);
		for (const { square, worth } of victims) {
			if (standing + worth + DELTA_MARGIN <= alpha) { break; }
			const movers = reached.get(square[0] * 8 + square[1]);
			for (const turn of eachLegalTurn(state, { capturesOnly: square, results: false, movers })) {
				if (losingCapture(turn, square, worth)) { continue; }
				const score = -this.quiesce(turn.after, -beta, -alpha, left - 1);
				best = Math.max(best, score);
				alpha = Math.max(alpha, best);
				if (alpha >= beta) { return best; }
			}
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
		const rank = turn => turn.key === best ? INFINITY : killers.some(k => k.key === turn.key) ? MATE : -evaluate(turn.after, this.freedom);
		return turns.map(turn => ({ turn, rank: rank(turn) })).sort((a, b) => b.rank - a.rank).map(r => r.turn);
	}
}

// The search for one turn (Searcher.chooseTurn's), done a slice at a time with step(): a Web Worker can read its
// messages between slices. Each depth's root turns are scored one by one and kept, so a pause loses at most the
// one in progress (and the Searcher's table keeps most of that). The result is the same as all at once, except
// that a level with a work limit does a little less with it.
class SearchJob {
	/** @param {Searcher} searcher @param {GameState} state @param {string | Level} level @param {() => number} rng */
	constructor(searcher, state, level, rng = Math.random) {
		const { depth, work = Infinity, nodes = Infinity, randomness, quiescence = 0, exact = randomness > 0 ? Infinity : 1, book = false, freedom = false }
			= typeof level == "string" ? LEVELS[level] : level;
		this.searcher = searcher;
		this.state = state;
		this.maxDepth = depth;
		this.maxWork = work;
		this.maxNodes = nodes;
		this.randomness = randomness;
		this.quiescence = quiescence;
		this.freedom = freedom;
		this.exact = exact;
		this.rng = rng;
		// Work done and positions searched by this job (other jobs may take turns with it)
		this.work = 0;
		this.nodes = 0;
		this.depth = 0; // the deepest finished
		/** @type {number | null} */
		this.scoreBefore = null; // the best score of the depth before it
		/** @type {Choice | null | undefined} */
		this.choice = undefined; // once finished
		/** @type {{ turn: Turn, score: number }[]} */
		this.scored = []; // the last finished depth's, best first
		/** @type {{ turn: Turn, score: number }[]} */
		this.partial = []; // the depth in progress', so far
		if (state.result) {
			this.choice = null;
		} else if (state.turnNumber == 0) {
			this.choice = { move: blankMove(), score: 0, depth: 0, nodes: 0, work: 0 }; // always pass on move 0
		} else if (book && searcher.book && (this.choice = bookChoice(searcher.book, state, rng))) {
			// (from the book: no search)
		} else {
			this.choice = undefined;
			searcher.startSearch(state, freedom);
			const turns = shuffled(searcher.turnsOf(state, positionKey(state), Infinity), rng);
			this.scored = turns.map(turn => ({ turn, score: 0 }));
			if (turns.length == 0) { this.choice = null; }
		}
	}

	// Search for about sliceWork more. Returns the choice once finished (null if there is no turn), or undefined if
	// there is more to do.
	/** @param {number} sliceWork @returns {Choice | null | undefined} */
	step(sliceWork) {
		if (this.choice !== undefined) { return this.choice; }
		const searcher = this.searcher;
		searcher.quiescence = this.quiescence;
		const sliceEnd = workDone() + sliceWork;
		while (this.depth < this.maxDepth) {
			const d = this.depth + 1;
			// The first depth always finishes, so there is always a turn to play
			const workBefore = workDone(), nodesBefore = searcher.nodes;
			const workEnd = d > 1 ? workBefore + this.maxWork - this.work : Infinity;
			searcher.nodeLimit = d > 1 ? nodesBefore + this.maxNodes - this.nodes : Infinity;
			try {
				this.searchDepth(d, sliceEnd, workEnd);
			} catch (err) {
				if (err !== STOP) { throw err; }
				if (workDone() < workEnd && searcher.nodes < searcher.nodeLimit) { return undefined; } // only the slice is over
				break;
			} finally {
				this.work += workDone() - workBefore;
				this.nodes += searcher.nodes - nodesBefore;
				searcher.workLimit = searcher.nodeLimit = Infinity;
			}
			if (Math.abs(this.scored[0].score) >= MATE - this.maxDepth) { break; } // a mate: no need to look deeper
		}
		return this.finish();
	}

	// Score every root turn to depth `d`, carrying on from those already scored at it (in the previous depth's
	// order, best first), stopping (STOP) once workDone() is at `sliceEnd`. Always scores at least one turn first, unless
	// `workEnd` (the level's limit) comes, so that each slice gets somewhere, however short. The best `exact` turns' scores are
	// exact; each later turn is only asked whether it beats the worst of them (a null window).
	/** @param {number} d @param {number} sliceEnd @param {number} workEnd */
	searchDepth(d, sliceEnd, workEnd) {
		const order = this.scored.map(s => s.turn);
		const first = this.partial.length;
		for (let i = first; i < order.length; i++) {
			const turn = order[i];
			this.searcher.workLimit = i == first ? workEnd : Math.min(sliceEnd, workEnd);
			if (i > first && workDone() >= sliceEnd) { throw STOP; }
			// alpha: the exact-th best score so far (-INFINITY until that many are scored)
			const alpha = this.partial.length < this.exact ? -INFINITY
				: this.partial.map(s => s.score).sort((a, b) => b - a)[this.exact - 1];
			const score = -this.searcher.negamax(turn.after, turn.key, d - 1, -INFINITY, -alpha, 1);
			this.partial.push({ turn, score });
		}
		// Stable: of equal scores, the earlier (the previous depth's better, or the shuffled order) stays first
		if (this.depth > 0) { this.scoreBefore = this.scored[0].score; }
		this.scored = this.partial.sort((a, b) => b.score - a.score);
		this.partial = [];
		this.depth = d;
	}

	// The turn to play: the best, or with randomness any within that many centipawns of it
	/** @returns {Choice} */
	finish() {
		const best = this.scored[0].score;
		// Without randomness only the best's score is exact: a turn shown as scoring the same may only be "no better"
		// (searchDepth), so the best (first of equals, as the sort is stable) is the one to play. With randomness
		// every score is exact.
		const candidates = this.randomness > 0 ? this.scored.filter(s => s.score >= best - this.randomness) : [this.scored[0]];
		const chosen = candidates[Math.floor(this.rng() * candidates.length)];
		this.choice = { move: chosen.turn.move, score: chosen.score, rating: steadyRating(chosen.score, this.scoreBefore), depth: this.depth, nodes: this.nodes,
			work: this.work };
		return this.choice;
	}
}

export { Searcher, SearchJob, LEVELS, MATE, isLate, steadyRating };
