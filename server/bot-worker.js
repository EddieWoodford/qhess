// Works out the computer's turns for rated games, off the server's own thread, so that other games don't wait
// (bots.js starts it). In: { moves, level, seed }. Out: { move } or { error }.

import { parentPort } from "node:worker_threads";
import { seededTurn, usesBook } from "../src/engine/ai/seeded.js";
import { loadBook } from "../src/engine/ai/book.js";

const port = /** @type {import("node:worker_threads").MessagePort} */ (parentPort);
/** @type {Promise<import("../src/engine/ai/book.js").Book> | null} */
let book = null; // (loaded the first time a level needs it)

port.on("message", async ({ moves, level, seed }) => {
	try {
		if (usesBook(level)) { book ??= loadBook(); }
		port.postMessage({ move: seededTurn(moves, level, seed, usesBook(level) ? await book : null) });
	} catch (err) {
		port.postMessage({ error: String(err) });
	}
});
