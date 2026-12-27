// The computer's side of rated games. It plays here, on the server, so that nobody can make it play badly. One turn is
// worked out at a time, in a worker (bot-worker.js); others wait their turn.
//
// It plays by the game's seed (src/engine/ai/seeded.js). The seed and the engine's version are kept with the result, so a
// game's turns can be checked, or later be worked out in the player's browser and checked here.

import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
/** @typedef {import("../src/shared/protocol.js").Move} Move */
/** @typedef {{ moves: Move[], level: string, seed: string }} Question */
/** @typedef {{ question: Question, resolve: (move: Move) => void, reject: (err: Error) => void }} Asked */

// A turn that takes this long never will be done (Expert's take several seconds)
const TOO_LONG_MS = 3 * 60 * 1000;

class Bots {
	constructor({ tooLongMs = TOO_LONG_MS, workerUrl = new URL("./bot-worker.js", import.meta.url) } = {}) {
		this.tooLongMs = tooLongMs;
		this.workerUrl = workerUrl;
		/** @type {Worker | null} */
		this.worker = null; // (started when first needed)
		/** @type {Asked[]} */
		this.queue = []; // the first is being worked out
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		this.timer = undefined;
	}

	// The computer's turn after these moves
	/** @param {Question} question @returns {Promise<Move>} */
	choose(question) {
		return new Promise((resolve, reject) => {
			this.queue.push({ question, resolve, reject });
			if (this.queue.length == 1) { this.next(); }
		});
	}

	next() {
		clearTimeout(this.timer);
		if (this.queue.length == 0) { return; }
		if (!this.worker) {
			const worker = this.worker = new Worker(this.workerUrl);
			worker.unref(); // don't keep Node running just for this
			worker.on("message", ({ move, error }) => {
				if (this.worker === worker) { this.answer(move ? null : new Error(error ?? "no turn"), move); }
			});
			worker.on("error", err => this.workerLost(worker, err));
			worker.on("exit", () => this.workerLost(worker, new Error("the worker stopped")));
		}
		this.timer = setTimeout(() => {
			const worker = this.worker;
			if (!worker) { return; }
			this.workerLost(worker, new Error("it took too long"));
			worker.terminate();
		}, this.tooLongMs);
		this.timer.unref?.();
		this.worker.postMessage(this.queue[0].question);
	}

	/** @param {Error | null} err @param {Move} [move] */
	answer(err, move) {
		const asked = this.queue.shift();
		if (err) { asked?.reject(err); } else { asked?.resolve(/** @type {Move} */ (move)); }
		this.next();
	}

	/** @param {Worker} worker @param {Error} err */
	workerLost(worker, err) {
		if (this.worker !== worker) { return; }
		this.worker = null; // (another starts for the next)
		this.answer(err);
	}

	close() {
		clearTimeout(this.timer);
		this.queue = [];
		const worker = this.worker;
		this.worker = null;
		return worker?.terminate();
	}
}

// The version of the engine, which the computer's turns depend on: a hash of its files (whatever their line ends)
/** @returns {string} */
function engineVersion() {
	const dir = new URL("../src/engine/", import.meta.url);
	const hash = createHash("sha256");
	for (const name of readdirSync(fileURLToPath(dir), { recursive: true }).map(f => String(f).replaceAll("\\", "/")).filter(f => f.endsWith(".js")).sort()) {
		hash.update(name + "\0" + readFileSync(new URL(name, dir), "utf8").replaceAll("\r\n", "\n") + "\0");
	}
	return hash.digest("hex").slice(0, 12);
}

export { Bots, engineVersion };
