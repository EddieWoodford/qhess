"use strict";

// Sends the games played in this browser (single player, against the computer, and what is played on from a reviewed
// game) to the server, which keeps every game for the admin page (server/games-api.js). Online games it keeps itself.
//
// After each move the whole game is sent again, so a move that didn't get through goes with the next one. While the
// server can't be reached it is tried again, less and less often, and the game is played on meanwhile.
//
// Each game has an id, made here, that says which game its moves belong to; the server works out what is a new
// branch of it. The ids are kept in this tab, like the saved games (controller.js), so a reload goes on with them.

import { serverUrl } from "./server-address.js";

/** @typedef {{ id: string, writer: string, kind: "single" | "computer" | "review", level?: string, color?: string, plies: string[] }} SentGame */

const STORAGE_KEY = "qhess.gameIds"; // JSON: { writer, single, computer }
const PASSWORD_KEY = "qhess.adminPassword"; // (localStorage: shared with the admin page)
const FIRST_RETRY_MS = 2000;
const LAST_RETRY_MS = 60000;

// A random id (crypto.randomUUID is missing on a page opened from another device's http:// address)
function newId() {
	const hex = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
	return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** @type {{ writer: string, single: string, computer: string }} */
const ids = { writer: newId(), single: newId(), computer: newId() };
try {
	Object.assign(ids, JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}"));
} catch {
	// (nothing was kept)
}
keepIds();

function keepIds() {
	try {
		sessionStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
	} catch {
		// The browser won't keep them: after a reload the game is saved as a new one
	}
}

// A new game starts: its moves aren't part of the last one
/** @param {"single" | "computer"} kind */
function startNewGame(kind) {
	ids[kind] = newId();
	keepIds();
}

// The games still to send, by the id they are sent with: only the latest state of each matters
/** @type {Map<string, { game: SentGame, onSaved?: (id: string) => void }>} */
const waiting = new Map();
let sending = false;

/** @param {SentGame} game @param {(id: string) => void} [onSaved] */
function send(game, onSaved) {
	if (game.plies.length < 2) { return; } // (kept from White's first move)
	waiting.set(game.id, { game, onSaved });
	if (!sending) { sendAll(); }
}

async function sendAll() {
	sending = true;
	let wait = FIRST_RETRY_MS;
	while (waiting.size > 0) {
		const [id, item] = /** @type {[string, { game: SentGame, onSaved?: (id: string) => void }]} */ (waiting.entries().next().value);
		const saved = await post(item.game);
		if (saved === "retry") {
			await new Promise(resolve => setTimeout(resolve, wait));
			wait = Math.min(wait * 2, LAST_RETRY_MS);
			continue; // (perhaps with later moves)
		}
		wait = FIRST_RETRY_MS;
		if (waiting.get(id) === item) { waiting.delete(id); }
		if (saved !== null) { item.onSaved?.(saved); }
	}
	sending = false;
}

// Resolves to the id of the game as saved, "retry", or null if the server won't have it (or has no saved games: a
// plain file server)
/** @param {SentGame} game */
async function post(game) {
	try {
		// (as text: JSON sent to another address would first need the server's leave, a request more each time.
		// keepalive: it still goes if the page is closed; browsers allow it up to 64 KB)
		const body = JSON.stringify(game);
		const res = await fetch(serverUrl("games"), { method: "POST", body, keepalive: body.length < 60000 });
		if (res.ok) { return /** @type {string} */ ((await res.json()).id); }
		return res.status == 429 || res.status >= 502 ? "retry" : null;
	} catch {
		return "retry";
	}
}

// Send a single-player or computer game as it is now
/** @param {"single" | "computer"} kind @param {string[]} plies @param {{ level?: string, color?: string }} [details] */
function saveGame(kind, plies, details = {}) {
	send({ id: ids[kind], writer: ids.writer, kind, ...details, plies });
}

// The same, straight away, for a link to it. Resolves to the id of the game as saved (a branch has its own), or null
// if it couldn't be.
/** @param {"single" | "computer"} kind @param {string[]} plies @param {{ level?: string, color?: string }} [details] */
function savedId(kind, plies, details = {}) {
	return postOnce({ id: ids[kind], writer: ids.writer, kind, ...details, plies });
}

/** @param {SentGame} game */
async function postOnce(game) {
	const saved = await post(game);
	return saved === "retry" ? null : saved;
}

// What is played on from a reviewed game, by a writer of its own each time: so that game is never changed, only
// branched off. save(plies, onSaved): onSaved(id) says which game now holds it; savedId(plies): as savedId above.
/** @param {string} id */
function reviewLog(id) {
	const game = (/** @type {string[]} */ plies) => ({ id, writer, kind: /** @type {const} */ ("review"), plies });
	const writer = newId();
	return {
		save: (/** @type {string[]} */ plies, /** @type {(id: string) => void} */ onSaved) => send(game(plies), onSaved),
		savedId: (/** @type {string[]} */ plies) => postOnce(game(plies)),
	};
}

// Read the saved games: path "" for the list, with the admin password; or a game's id. Throws an Error with the
// server's reason, and its status.
/** @param {string} path */
async function readGames(path = "") {
	const password = savedPassword();
	const res = await fetch(serverUrl("games" + (path && "/" + encodeURIComponent(path))),
		{ cache: "no-store", headers: password ? { Authorization: "Bearer " + encodeURIComponent(password) } : {} });
	const body = await res.json().catch(() => ({ error: "This server has no saved games" }));
	if (!res.ok) { throw Object.assign(new Error(body.error), { status: res.status }); }
	return body;
}

function savedPassword() {
	try {
		return localStorage.getItem(PASSWORD_KEY) ?? "";
	} catch {
		return "";
	}
}

/** @param {string} password */
function savePassword(password) {
	try {
		localStorage.setItem(PASSWORD_KEY, password);
	} catch {
		// The browser won't keep it
	}
}

export { startNewGame, saveGame, savedId, reviewLog, readGames, savePassword };
