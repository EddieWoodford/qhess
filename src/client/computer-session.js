"use strict";

// A game against the computer: the session interface of session.js (getState, reset, submitMove, onChange), with
// the computer playing one side. After each of the player's moves it asks the computer opponent (in a Web Worker,
// src/engine/ai/worker.js) for its turn, and plays it when the answer comes: like a multiplayer opponent, the
// computer's move arrives later through onChange.
//
// Also: color (the computer's side), level, thinking (true while waiting for the computer's turn),
// onEvent(listener) with { type: "thinking" } / { type: "moved" } / { type: "error", message }, and leave() to stop.

import { LocalSession } from "./session.js";
import { ComputerPlayer } from "../engine/ai/player.js";
/** @typedef {import("../engine/state.js").GameState} GameState */
/** @typedef {import("../shared/protocol.js").Move} Move */
/** @typedef {import("../engine/ai/player.js").PlayerRequest} PlayerRequest */
/** @typedef {import("../engine/ai/player.js").PlayerReply} PlayerReply */
/** @typedef {{ postMessage(request: PlayerRequest): void, onmessage: ((event: { data: PlayerReply }) => void) | null, terminate(): void }} PlayerPort */
/** @typedef {{ type: "thinking" } | { type: "moved" } | { type: "error", message: string }} ComputerEvent */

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
		this.think();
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

	stopThinking() {
		if (this.thinking) {
			this.player.postMessage({ type: "stop" });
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
		this.emit({ type: "moved" });
	}

	// Stop the computer for good (the session is no longer used)
	leave() {
		this.stopThinking();
		this.player.terminate();
	}
}

export { ComputerSession, inPagePlayer };
