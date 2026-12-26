"use strict";

// The admin page (admin/index.html): every saved game, newest first, with the branches made by rewinding nested
// under the game they left. Each links to the game page, which shows it at its end (controller.js startReview).

import { readGames, savePassword } from "./game-log.js";
import { levelName } from "./level-info.js";

/** @typedef {ReturnType<import("../../server/archive.js").GameArchive["list"]>[number]} SavedGame */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const COLORS = { w: "White", b: "Black" };

/** @type {SavedGame[]} */
let games = [];

async function load() {
	$("message").textContent = "Loading… (the server can take up to a minute to wake)";
	try {
		const answer = await readGames();
		games = answer.games;
		$("login").hidden = true;
		$("games").hidden = false;
		$("message").textContent = answer.persistent ? "" : "Warning: the server has no database file, so these games will be lost when it restarts.";
		draw();
	} catch (/** @type {any} */ err) {
		$("login").hidden = err.status != 401;
		$("message").textContent = err.status ? err.message : "Couldn't reach the server. Reload the page to try again.";
	}
}

function draw() {
	/** @type {Map<string | null, SavedGame[]>} */
	const children = new Map();
	for (const game of games) { children.set(game.parent, [...children.get(game.parent) ?? [], game]); }
	const branches = (/** @type {SavedGame} */ game) => children.get(game.id) ?? [];
	const filter = /** @type {HTMLSelectElement} */ ($("filter")).value;
	const has = (/** @type {SavedGame} */ game) => !filter || game.kind == filter || branches(game).some(has);
	const item = (/** @type {SavedGame} */ game) => {
		const li = document.createElement("li");
		const link = document.createElement("a");
		link.href = "../?game=" + encodeURIComponent(game.id);
		link.textContent = new Date(game.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
		const about = document.createElement("span");
		about.textContent = describe(game);
		li.append(link, " ", about);
		if (branches(game).length > 0) {
			const ul = document.createElement("ul");
			ul.append(...branches(game).map(item));
			li.append(ul);
		}
		return li;
	};
	const shown = (children.get(null) ?? []).filter(has).reverse(); // (they come oldest first)
	$("list").replaceChildren(...shown.map(item));
	if (shown.length == 0) { $("list").textContent = "No games yet."; }
}

/** @param {SavedGame} game */
function describe(game) {
	const parts = [];
	if (game.parent !== null) { parts.push("from " + plyLabel(game.forkPly)); }
	if (game.kind == "online") {
		parts.push("Online " + (game.code ?? ""));
	} else if (game.kind == "computer") {
		parts.push(COLORS[game.color ?? "w"] + " against the computer (" + levelName(game.level ?? "") + ")");
	} else {
		parts.push(game.kind == "review" ? "Review" : "Single player");
	}
	const moves = Math.floor(game.plyCount / 2); // White's moves (the first ply is Black's move 0)
	parts.push(moves + (moves == 1 ? " move" : " moves"), outcome(game));
	return parts.join(" · ");
}

// The turn label of a game's ply number i, from 0: "0b", "1w", "1b", "2w"...
/** @param {number} i */
function plyLabel(i) {
	return Math.ceil(i / 2) + (i % 2 == 1 ? "w" : "b");
}

/** @param {SavedGame} game */
function outcome(game) {
	if (game.result == "stalemate") { return "Draw by stalemate"; }
	if (!game.winner) { return "Unfinished"; }
	return COLORS[game.winner] + " won by " + (game.result == "resigned" ? "surrender" : "checkmate");
}

$("filter").addEventListener("change", draw);
$("login").addEventListener("submit", e => {
	e.preventDefault();
	savePassword(/** @type {HTMLInputElement} */ ($("password")).value);
	load();
});
load();
