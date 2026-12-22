"use strict";

// A game against the computer: the session interface of session.js (getState, reset, submitMove, onChange), with
// the computer playing one side. After each of the player's moves it asks the computer opponent (in a Web Worker,
// src/engine/ai/worker.js) for its turn, and plays it when the answer comes: like a multiplayer opponent, the
// computer's move arrives later through onChange.
//
// Also: color (the computer's side), level, thinking (true while waiting for the computer's turn),
// onEvent(listener) with { type: "thinking" } / { type: "moved", move, depth, score, ms, pondered, book } (its move, and
// the search's figures, see player.js) / { type: "error", message }, load(lines) to carry on from a game's plies,
// leave() to stop,
// and stage(move) to tell the computer which turn the player has staged (before Submit).
//
// While it's the player's turn the computer ponders its answers to their likeliest turns, and to the staged one
// first (see player.js), but only while the page is visible.

import { LocalSession } from "./session.js";
import { parseMoveText } from "../engine/notation.js";
import { ComputerPlayer } from "../engine/ai/player.js";
/** @typedef {import("../engine/state.js").GameState} GameState */
/** @typedef {import("../shared/protocol.js").Move} Move */
/** @typedef {import("../engine/ai/player.js").PlayerRequest} PlayerRequest */
/** @typedef {import("../engine/ai/player.js").PlayerReply} PlayerReply */
/** @typedef {{ postMessage(request: PlayerRequest): void, onmessage: ((event: { data: PlayerReply }) => void) | null, terminate(): void }} PlayerPort */
/** @typedef {{ type: "thinking" } | { type: "moved", move: Move, depth: number, rating: number, ms: number, pondered: boolean, book: boolean } | { type: "error", message: string }} ComputerEvent */

// The computer opponent in a Web Worker, or (where there are no workers, or the worker can't start) in this page
/** @returns {PlayerPort} */
function startPlayer() {
	if (typeof Worker != "undefined") {
		try {
			return /** @type {PlayerPort} */ (/** @type {unknown} */ (new Worker(new URL("../engine/ai/worker.js", import.meta.url), { type: "module" })));
		} catch {
			// (falls through to running it here)
		}
	}
	return inPagePlayer();
}

// The computer opponent run in this thread, behind the same messages as the worker: it thinks a slice at a time
// between other work, so a page stays usable (if slower). Also for the Node tests.
/** @returns {PlayerPort} */
function inPagePlayer() {
	const later = fn => setTimeout(fn, 0);
	/** @type {PlayerPort} */
	const port = {
		onmessage: null,
		postMessage: request => later(() => player.receive(structuredClone(request))),
		terminate: () => player.receive({ type: "stop" }),
	};
	const player = new ComputerPlayer(reply => later(() => port.onmessage?.({ data: reply })), later);
	return port;
}

class ComputerSession {
	/**
	 * @param {{ color: "w" | "b", level: string, startPlayer?: () => PlayerPort }} options
	 *   color: the computer's side; level: a LEVELS name (search.js); startPlayer: where the computer runs
	 */
	constructor({ color, level, startPlayer: start = startPlayer }) {
		this.color = color;
		this.level = level;
		this.local = new LocalSession();
		this.thinking = false;
		/** @type {((event: ComputerEvent) => void)[]} */
		this.eventListeners = [];
		this.asked = 0; // the id of the last question to the computer (a reply to an older one is ignored)
		this.player = this.connect(start());
		this.onVisibility = () => this.player.postMessage({ type: "visible", visible: document.visibilityState != "hidden" });
		if (typeof document != "undefined") {
			document.addEventListener("visibilitychange", this.onVisibility);
			this.onVisibility();
		}
		this.think();
		this.ponder();
	}

	/** @param {PlayerPort} player */
	connect(player) {
		player.onmessage = event => this.reply(event.data);
		const worker = /** @type {any} */ (player);
		if (typeof worker.addEventListener == "function") {
			// A worker that can't load its scripts: think in the page instead
			worker.addEventListener("error", event => {
				event.preventDefault?.();
				if (this.player !== player) { return; }
				player.terminate();
				this.player = this.connect(inPagePlayer());
				this.thinking = false;
				this.think();
				this.ponder();
			});
		}
		return player;
	}

	getState() {
		return this.local.getState();
	}

	/** @param {(state: GameState) => void} listener */
	onChange(listener) {
		this.local.onChange(listener);
	}

	/** @param {(event: ComputerEvent) => void} listener */
	onEvent(listener) {
		this.eventListeners.push(listener);
	}

	/** @param {ComputerEvent} event */
	emit(event) {
		for (const listener of this.eventListeners) {
			listener(event);
		}
	}

	reset() {
		this.stopThinking();
		this.local.reset();
		this.think();
		this.ponder();
	}

	// Carry on from the game with these plies (notation, one per ply), whoever played them: a game resumed from
	// part-way. If one can't be played, the game stops before it and the error is returned.
	/** @param {string[]} lines @returns {{ ok: true } | { ok: false, error: string }} */
	load(lines) {
		this.stopThinking();
		this.local.reset();
		/** @type {{ ok: true } | { ok: false, error: string }} */
		let outcome = { ok: true };
		for (const line of lines) {
			const { turn, ...move } = parseMoveText(line);
			const result = this.local.submitMove(move);
			if (!result.ok) {
				outcome = { ok: false, error: "couldn't play '" + line + "': " + result.error };
				break;
			}
		}
		this.think();
		this.ponder();
		return outcome;
	}

	// The player's turn (or surrender). Refused while it is the computer's turn.
	/** @param {Move} move */
	submitMove(move) {
		if (this.local.state.turnColor == this.color) {
			return { ok: false, error: "it's the computer's turn" };
		}
		const result = this.local.submitMove(move);
		if (result.ok) {
			this.think();
		}
		return result;
	}

	// If it is the computer's turn, ask it for its move
	think() {
		const state = this.local.state;
		if (state.result !== null || state.turnColor != this.color || this.thinking) { return; }
		this.thinking = true;
		this.asked++;
		this.player.postMessage({ type: "choose", id: this.asked, history: state.history, level: this.level });
		this.emit({ type: "thinking" });
	}

	// If it is the player's turn, have the computer ponder its answers to it (not on move 0: nothing to answer)
	ponder() {
		const state = this.local.state;
		if (state.result !== null || state.turnColor == this.color || state.turnNumber == 0) { return; }
		this.player.postMessage({ type: "ponder", history: state.history, level: this.level });
	}

	// The player has staged this turn (null: none): the computer ponders its answer to it first
	/** @param {Move | null} move */
	stage(move) {
		this.player.postMessage({ type: "staged", move });
	}

	stopThinking() {
		this.player.postMessage({ type: "stop" }); // (pondering too)
		if (this.thinking) {
			this.thinking = false;
			this.asked++;
		}
	}

	/** @param {PlayerReply} reply */
	reply(reply) {
		if (reply.id !== this.asked || !this.thinking) { return; } // an answer to a question no longer asked
		this.thinking = false;
		if (reply.type == "error") {
			this.emit({ type: "error", message: reply.message });
			return;
		}
		if (reply.move === null) { return; } // (the game is over: nothing to play)
		const result = this.local.submitMove(reply.move);
		if (!result.ok) {
			this.emit({ type: "error", message: "the computer's move couldn't be played: " + result.error });
			return;
		}
		this.emit({ type: "moved", move: reply.move, depth: reply.depth, rating: reply.rating, ms: reply.ms, pondered: reply.pondered, book: reply.book });
		this.ponder();
	}

	// Stop the computer for good (the session is no longer used)
	leave() {
		this.stopThinking();
		this.player.terminate();
		if (typeof document != "undefined") {
			document.removeEventListener("visibilitychange", this.onVisibility);
		}
	}
}

export { ComputerSession, inPagePlayer };
