"use strict";

// The computer opponent's side of its messages: what src/engine/ai/worker.js runs in a Web Worker, and what
// computer-session.js runs in the page itself where there is no worker (and the Node tests). No page code.
//
// Messages in:
//   { type: "choose", id, history, level }  choose a turn for the side to move in the game whose history (as
//                                           state.history: one ply per line) is given, at a LEVELS name (or a
//                                           Level). Replaces any search in progress (its answer never comes), and
//                                           ends pondering, using what it found.
//   { type: "ponder", history, level }      it's the opponent's turn in this game: until the next "choose", search
//                                           the computer's answers to their likeliest turns (see below)
//   { type: "staged", move }                the opponent has staged this turn (applyMove's shape; null: none):
//                                           ponder the answer to it first
//   { type: "visible", visible }            whether the page is visible: pondering pauses while it isn't
//   { type: "stop" }                        stop searching and pondering (no answer comes)
// Messages out:
//   { type: "chosen", id, move, score, rating, depth, nodes, ms, pondered, book }
//                                           move: the turn (applyMove's shape), or null if none; pondered: whether
//                                           it carried on from pondering; ms: how long the
//                                           player waited for it; book: whether it came from the opening
//                                           book (book.js; depth is then the book's); score: as the level sees it;
//                                           rating: for the player to see, the same for every level (see RATING)
//   { type: "error", id, message }          the history couldn't be played, or the search failed
//
// Searches run a slice at a time (SLICE_WORK), handing back between slices so that new messages are read.
//
// Pondering: while the opponent thinks, the computer searches its answer to each of their PONDER_TURNS likeliest
// turns (as its search so far rates them for them), a slice each in turn, and to their staged turn before those.
// Each answer's search is kept by the position it answers: if the opponent then plays that turn, "choose" carries
// on from it. A pondered search has the level's usual work limit, in all: the answer comes sooner, but the level is
// no stronger for the opponent taking their time. Pondering stops once every answer is finished, and pauses while
// the page is hidden.
//
// The opening book is loaded the first time a level needs it (search.js Level book); messages that come while it
// loads wait for it, in order.

import { createInitialState, cloneState } from "../state.js";
import { applyMove } from "../game.js";
import { getHistoryLines, parseMoveText } from "../notation.js";
import { legalTurns } from "../turns.js";
import { positionKey } from "../position-hash.js";
import { Searcher, SearchJob, LEVELS, MATE } from "./search.js";
import { loadBook } from "./book.js";
import { evaluate } from "./evaluate.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../../shared/protocol.js").Move} Move */
/** @typedef {import("./search.js").Level} Level */
/** @typedef {import("./search.js").Choice} Choice */
/** @typedef {{ type: "choose", id: number, history: string, level: string | Level } | { type: "ponder", history: string, level: string | Level }
 *   | { type: "staged", move: Move | null } | { type: "visible", visible: boolean } | { type: "stop" }} PlayerRequest */
/** @typedef {{ type: "chosen", id: number, move: Move | null, score: number, rating: number, depth: number, nodes: number, ms: number, pondered: boolean, book: boolean }
 *   | { type: "error", id: number, message: string }} PlayerReply */

const SLICE_WORK = 1500; // (about 30 ms: see search.js Level work)
const PONDER_TURNS = 4;

// How the position is rated for the player (the who's-ahead bar) after a turn chosen without Expert's scoring
// (freedom: evaluate.js), from the book or at random: a short search of its own, which the level never learns of.
// Expert's own search is its rating.
const RATING = { depth: 8, work: 10000, randomness: 0, quiescence: 4, freedom: true };

// The search that rates the position after the turn `job` chose; null if its own rating will do, or the game is
// over
/** @param {SearchJob} job @param {Choice} choice */
function ratingJob(job, choice) {
	if ((job.freedom && !choice.book) || job.state.turnNumber == 0) { return null; }
	const after = cloneState(job.state);
	applyMove(after, choice.move);
	return after.result ? null : new SearchJob(new Searcher(), after, RATING, () => 0.5);
}

// The opponent's rating of the position after a turn, as one for the side that played it (a mate is a ply further off)
/** @param {number} rating */
function ratingBefore(rating) {
	return Math.abs(rating) >= MATE - 1000 ? Math.sign(rating) - rating : -rating;
}

class ComputerPlayer {
	/**
	 * @param {(reply: PlayerReply) => void} post  sends a reply
	 * @param {(fn: () => void) => void} defer  runs fn later, after any messages that have arrived
	 */
	constructor(post, defer) {
		this.post = post;
		this.defer = defer;
		this.searcher = new Searcher();
		// The game as last given: its plies, and the state after them
		/** @type {string[]} */
		this.lines = [];
		this.state = createInitialState();
		// asked: when; rater: once the job has finished, the search that rates its turn (ratingJob)
		/** @type {{ id: number, job: SearchJob, pondered: boolean, asked: number, rater?: SearchJob | null } | null} */
		this.current = null;
		/**
		 * Pondering: the searches of the answers to the opponent's turns, by the positionKey after the turn; their
		 * order; the staged turn's key; which to step next
		 * @type {{ state: GameState, level: string | Level, jobs: Map<number, SearchJob>, order: number[], staged: number | null, next: number } | null}
		 */
		this.pondering = null;
		this.visible = true;
		this.scheduled = false; // whether a slice is due
		/** @type {PlayerRequest[] | null} */
		this.waiting = null; // the messages that came while the book was loading
	}

	/** @param {PlayerRequest} request */
	receive(request) {
		if (this.waiting !== null) {
			this.waiting.push(request);
			return;
		}
		if ("level" in request && this.searcher.book === null
			&& (typeof request.level == "string" ? LEVELS[request.level] : request.level)?.book) {
			this.waiting = [request];
			// (A book that won't load: play without one)
			loadBook().catch(() => ({ depth: 0, positions: new Map() })).then(book => {
				this.searcher.book = book;
				const waiting = /** @type {PlayerRequest[]} */ (this.waiting);
				this.waiting = null;
				for (const r of waiting) { this.receive(r); }
			});
			return;
		}
		if (request.type == "stop") {
			this.current = null;
			this.pondering = null;
		} else if (request.type == "visible") {
			this.visible = request.visible;
			this.schedule();
		} else if (request.type == "staged") {
			this.stage(request.move);
		} else if (request.type == "ponder") {
			this.current = null;
			this.pondering = null;
			try {
				this.catchUp(request.history);
				this.startPondering(request.level);
			} catch {
				// (Nothing to ponder: the "choose" that follows reports the problem)
			}
		} else if (request.type == "choose") {
			this.current = null;
			try {
				this.catchUp(request.history);
				const asked = performance.now();
				const pondered = this.pondering?.jobs.get(positionKey(this.state));
				this.pondering = null;
				if (pondered && this.state.result === null) {
					this.current = { id: request.id, job: pondered, pondered: true, asked };
				} else {
					this.current = { id: request.id, job: new SearchJob(this.searcher, this.state, request.level), pondered: false, asked };
				}
				this.schedule();
			} catch (err) {
				this.post({ type: "error", id: request.id, message: err instanceof Error ? err.message : String(err) });
			}
		}
	}

	// Bring this.state to the game with this history: playing only the new plies when it carries on from the last
	/** @param {string} history */
	catchUp(history) {
		const lines = getHistoryLines(history);
		const carriesOn = this.lines.length <= lines.length && this.lines.every((line, i) => line == lines[i]);
		if (!carriesOn) {
			this.lines = [];
			this.state = createInitialState();
		}
		for (const line of lines.slice(this.lines.length)) {
			const { turn, ...move } = parseMoveText(line);
			const result = applyMove(this.state, move);
			if (!result.ok) {
				// Start again from nothing next time
				this.lines = [];
				this.state = createInitialState();
				throw new Error("couldn't play '" + line + "': " + result.error);
			}
			this.lines.push(line);
		}
	}

	// Start pondering this.state, where it is the opponent's turn: on their likeliest turns, as the computer's
	// searches so far rate them (its table's score where it has one, else the evaluation), best for them first
	/** @param {string | Level} level */
	startPondering(level) {
		const state = this.state;
		if (state.result !== null || state.turnNumber == 0) { return; } // (move 0: the computer moves straight away)
		const turns = legalTurns(state, { potentialChecks: this.searcher.potentialChecks(state), results: false });
		// The score for the computer, to move after the turn: the opponent wants it low
		const forComputer = turn => this.searcher.table.get(turn.key)?.score ?? evaluate(turn.after, this.searcher.freedom);
		const likeliest = turns.map(turn => ({ turn, score: forComputer(turn) }))
			.sort((a, b) => a.score - b.score).slice(0, PONDER_TURNS).map(t => t.turn);
		this.pondering = { state, level, jobs: new Map(), order: [], staged: null, next: 0 };
		for (const turn of likeliest) {
			this.addPonderJob(turn.after, turn.key);
		}
		this.schedule();
	}

	// Ponder the answer to the position `after` (positionKey `key`), if not already
	/** @param {GameState} after @param {number} key */
	addPonderJob(after, key) {
		const pondering = /** @type {NonNullable<ComputerPlayer["pondering"]>} */ (this.pondering);
		if (pondering.jobs.has(key)) { return; }
		const job = new SearchJob(this.searcher, after, pondering.level);
		pondering.jobs.set(key, job);
		pondering.order.push(key);
	}

	// The opponent staged `move` (or unstaged, null): ponder the answer to it first
	/** @param {Move | null} move */
	stage(move) {
		const pondering = this.pondering;
		if (pondering === null) { return; }
		pondering.staged = null;
		if (move === null) { return; }
		const after = cloneState(pondering.state);
		if (!applyMove(after, move, { result: false }).ok) { return; }
		const key = positionKey(after);
		this.addPonderJob(after, key);
		pondering.staged = key;
		this.schedule();
	}

	// Run a slice later, unless one is already due
	schedule() {
		if (this.scheduled) { return; }
		this.scheduled = true;
		this.defer(() => {
			this.scheduled = false;
			this.run();
		});
	}

	// One slice: of the search asked for, or else of pondering. Then the next, while there is work.
	run() {
		if (this.current !== null) {
			this.runChoice(this.current);
		} else if (this.pondering !== null && this.visible) {
			this.runPondering(this.pondering);
		}
	}

	/** @param {NonNullable<ComputerPlayer["current"]>} current */
	runChoice(current) {
		let choice, rated;
		try {
			choice = current.job.step(SLICE_WORK);
			if (choice && current.rater === undefined) { current.rater = ratingJob(current.job, choice); }
			rated = current.rater?.step(SLICE_WORK);
		} catch (err) {
			this.current = null;
			this.post({ type: "error", id: current.id, message: err instanceof Error ? err.message : String(err) });
			return;
		}
		if (choice === undefined || (current.rater && rated === undefined)) {
			this.schedule();
			return;
		}
		this.current = null;
		this.post({ type: "chosen", id: current.id, move: choice?.move ?? null, score: choice?.score ?? 0,
			rating: rated ? ratingBefore(rated.rating ?? 0) : choice?.rating ?? choice?.score ?? 0,
			depth: choice?.depth ?? 0, nodes: choice?.nodes ?? 0, ms: performance.now() - current.asked, pondered: current.pondered,
			book: choice?.book ?? false });
	}

	/** @param {NonNullable<ComputerPlayer["pondering"]>} pondering */
	runPondering(pondering) {
		const unfinished = key => /** @type {SearchJob} */ (pondering.jobs.get(key)).choice === undefined;
		let key = pondering.staged !== null && unfinished(pondering.staged) ? pondering.staged : null;
		for (let i = 0; key === null && i < pondering.order.length; i++) {
			const next = pondering.order[(pondering.next + i) % pondering.order.length];
			if (unfinished(next)) {
				key = next;
				pondering.next = (pondering.next + i + 1) % pondering.order.length;
			}
		}
		if (key === null) {
			return; // all done: idle until the next message (the searches are kept for "choose")
		}
		try {
			/** @type {SearchJob} */ (pondering.jobs.get(key)).step(SLICE_WORK);
		} catch {
			pondering.jobs.delete(key); // (never used: "choose" searches afresh)
			pondering.order = pondering.order.filter(k => k != key);
		}
		this.schedule();
	}
}

export { ComputerPlayer, SLICE_WORK, PONDER_TURNS, RATING };
