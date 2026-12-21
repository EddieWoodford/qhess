"use strict";

// The computer opponent's side of its messages: what src/engine/ai/worker.js runs in a Web Worker, and what
// computer-session.js runs in the page itself where there is no worker (and the Node tests). No page code.
//
// Messages in:
//   { type: "choose", id, history, level }  choose a turn for the side to move in the game whose history (as
//                                           state.history: one ply per line) is given, at a LEVELS name. Replaces
//                                           any search in progress (its answer never comes).
//   { type: "stop" }                        stop the search in progress (its answer never comes)
// Messages out:
//   { type: "chosen", id, move, score, depth, nodes, ms }   move: the turn (applyMove's shape), or null if none
//   { type: "error", id, message }                          the history couldn't be played, or the search failed
//
// The search runs a slice at a time (SLICE_MS), handing back between slices so that new messages are read.

import { createInitialState } from "../state.js";
import { applyMove } from "../game.js";
import { getHistoryLines, parseMoveText } from "../notation.js";
import { Searcher, SearchJob } from "./search.js";
/** @typedef {import("../state.js").GameState} GameState */
/** @typedef {import("../../shared/protocol.js").Move} Move */
/** @typedef {{ type: "choose", id: number, history: string, level: string } | { type: "stop" }} PlayerRequest */
/** @typedef {{ type: "chosen", id: number, move: Move | null, score: number, depth: number, nodes: number, ms: number }
 *   | { type: "error", id: number, message: string }} PlayerReply */

const SLICE_MS = 30;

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
		/** @type {{ id: number, job: SearchJob } | null} */
		this.current = null;
	}

	/** @param {PlayerRequest} request */
	receive(request) {
		if (request.type == "stop") {
			this.current = null;
		} else if (request.type == "choose") {
			this.current = null;
			try {
				this.catchUp(request.history);
				this.current = { id: request.id, job: new SearchJob(this.searcher, this.state, request.level) };
				this.defer(() => this.run());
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

	// Search for a slice; send the turn once found, or carry on later
	run() {
		const current = this.current;
		if (current === null) { return; }
		let choice;
		try {
			choice = current.job.step(SLICE_MS);
		} catch (err) {
			this.current = null;
			this.post({ type: "error", id: current.id, message: err instanceof Error ? err.message : String(err) });
			return;
		}
		if (this.current !== current) { return; } // (can't happen: messages are read between slices)
		if (choice === undefined) {
			this.defer(() => this.run());
			return;
		}
		this.current = null;
		this.post({ type: "chosen", id: current.id, move: choice?.move ?? null, score: choice?.score ?? 0,
			depth: choice?.depth ?? 0, nodes: choice?.nodes ?? 0, ms: choice?.ms ?? 0 });
	}
}

export { ComputerPlayer, SLICE_MS };
