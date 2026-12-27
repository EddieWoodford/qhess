"use strict";

// The games page (games/index.html): every saved game, newest first, with the branches made by rewinding nested
// under the game they left. Each links to the game page, which shows it at its end (controller.js startReview).
// A signed-in player can see just their own (games/?mine), with who they played: nobody else is shown that.

import { readGames } from "./game-log.js";
import { onAccount, loadAccount, readMyGames } from "./account.js";
import { levelName } from "./level-info.js";
import { reloadOnServerRestart } from "./server-address.js";

reloadOnServerRestart();

/** @typedef {ReturnType<import("../../server/archive.js").GameArchive["list"]>[number]} SavedGame */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const COLORS = { w: "White", b: "Black" };

/** @typedef {Awaited<ReturnType<typeof readMyGames>>[number]} MyGame */

/** @type {SavedGame[]} */
let games = [];
/** @type {MyGame[] | null} */
let mine = null; // once asked for
const filterBox = /** @type {HTMLSelectElement} */ ($("filter"));

async function load() {
	$("message").textContent = "Loading… (the server can take up to a minute to wake)";
	try {
		const answer = await readGames();
		games = answer.games;
		$("games").hidden = false;
		$("message").textContent = answer.persistent ? "" : "Warning: the server has no database file, so these games will be lost when it restarts.";
		draw();
	} catch (/** @type {any} */ err) {
		$("message").textContent = err.status ? err.message : "Couldn't reach the server. Reload the page to try again.";
	}
}

function draw() {
	/** @type {Map<string | null, SavedGame[]>} */
	const children = new Map();
	for (const game of games) { children.set(game.parent, [...children.get(game.parent) ?? [], game]); }
	if (filterBox.value == "mine") {
		drawMine();
		return;
	}
	const branches = (/** @type {SavedGame} */ game) => children.get(game.id) ?? [];
	const filter = filterBox.value;
	const has = (/** @type {SavedGame} */ game) => !filter || game.kind == filter || branches(game).some(has);
	const item = (/** @type {SavedGame} */ game) => {
		const li = gameItem(game, describe(game));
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

// A line of the list: the game's date, linking to it, and what is said about it
/** @param {{ id: string, startedAt: number }} game @param {string} text */
function gameItem(game, text) {
	const li = document.createElement("li");
	const link = document.createElement("a");
	link.href = "../?game=" + encodeURIComponent(game.id);
	link.textContent = new Date(game.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
	const about = document.createElement("span");
	about.textContent = text;
	li.append(link, " ", about);
	return li;
}

// The signed-in player's own games
async function drawMine() {
	if (mine === null) {
		$("list").textContent = "Loading…";
		try {
			mine = await readMyGames();
		} catch (/** @type {any} */ err) {
			$("list").textContent = err.message;
			return;
		}
		if (filterBox.value != "mine") { return; }
	}
	$("list").replaceChildren(...mine.map(game => gameItem(game, describeMine(game))));
	if (mine.length == 0) { $("list").textContent = "No games yet. The games you play while signed in are listed here."; }
}

/** @param {MyGame} game */
function describeMine(game) {
	const rating = game.rating ? ["rating " + Math.round(game.rating.before) + " → " + Math.round(game.rating.after)] : [];
	if (game.kind != "online") { return [describe(game), ...rating].join(" · "); }
	const opponent = game.opponent === null ? "someone not signed in" : game.opponent || "a deleted player";
	return [COLORS[game.side ?? "w"] + " against " + opponent, movesPlayed(game), outcome(game), ...rating].join(" · ");
}

/** @param {{ plyCount: number }} game */
function movesPlayed(game) {
	const moves = Math.floor(game.plyCount / 2); // White's moves (the first ply is Black's move 0)
	return moves + (moves == 1 ? " move" : " moves");
}

/** @param {SavedGame} game */
function describe(game) {
	const parts = [];
	if (game.parent !== null) { parts.push("from " + plyLabel(game.forkPly)); }
	if (game.kind == "online") {
		parts.push("Online");
	} else if (game.kind == "computer") {
		parts.push(COLORS[game.color ?? "w"] + " against the computer (" + levelName(game.level ?? "") + ")");
	} else {
		parts.push(game.kind == "review" ? "Review" : "Single player");
	}
	parts.push(movesPlayed(game), outcome(game));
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
	const loser = COLORS[game.winner == "w" ? "b" : "w"];
	return COLORS[game.winner] + " won" + ({ resigned: " by surrender", checkmate: " by checkmate", left: ": " + loser + " left",
		away: ": " + loser + " was disconnected", time: ": " + loser + " ran out of time" }[game.result ?? ""] ?? "");
}

filterBox.addEventListener("change", draw);
onAccount(({ user }) => {
	const option = /** @type {HTMLOptionElement} */ ($("mine"));
	option.hidden = option.disabled = user === null;
	if (user && new URL(location.href).searchParams.has("mine")) {
		filterBox.value = "mine";
		draw();
	}
});
loadAccount();
load();
