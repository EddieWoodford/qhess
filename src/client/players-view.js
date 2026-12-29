"use strict";

// The two players, by the board on their own sides (style.css 3 places them): each one's name, and under the computer's
// what its level does, unless the Settings tab's switch hides it (body.hide-level-notes). It never scrolls, nor
// takes room from the board: where it doesn't fit it is said in short (fitNotes).

import { dom } from "./dom.js";
import { getAccount, onAccount } from "./account.js";
import { LEVEL_INFO, levelName } from "./level-info.js";

const COLOR_NAMES = { w: "White", b: "Black" };

// Who plays a colour: { name, detail: said after it, level: the computer's, or null }
/** @param {any} view  see render.js @param {"w" | "b"} color */
function playerOf({ multiplayer: mp, computer: cp, tour }, color) {
	const game = tour ? null : mp ?? cp;
	if (!game?.color) { return { name: COLOR_NAMES[color], detail: "", level: null }; } // (one screen, or not known yet)
	const mine = game.color == color;
	const level = mine ? null : mp ? mp.bot : cp.level;
	const player = mp?.players[color]; // (null if not signed in)
	if (level) { return { name: levelName(level), detail: "computer, rated " + LEVEL_INFO[level]?.elo, level }; }
	const name = player?.name ?? (mine ? getAccount().user?.name : null);
	const rating = player ? "rated " + player.rating : "";
	if (!name) { return { name: mine ? "You" : "Opponent", detail: rating, level }; }
	return { name, detail: [mine ? "you" : "", rating].filter(Boolean).join(", "), level };
}

/** @type {any} */
let lastView = null;
/** @param {any} view */
function drawPlayers(view) {
	lastView = view;
	for (const color of /** @type {const} */ (["w", "b"])) {
		const { name, detail, level } = playerOf(view, color);
		const text = JSON.stringify([name, detail, level]);
		const el = dom.players[color];
		if (el.dataset.shown == text) { continue; } // (unchanged)
		el.dataset.shown = text;
		const nameLine = document.createElement("div");
		nameLine.className = "player-name";
		nameLine.textContent = name;
		if (detail) {
			const small = document.createElement("span");
			small.className = "player-detail";
			small.textContent = " · " + detail;
			nameLine.append(small);
		}
		const notes = document.createElement("ul");
		notes.className = "player-notes";
		el.replaceChildren(nameLine, ...(level ? [notes] : []));
		el.dataset.level = level ?? "";
		fitNotes(el);
	}
}

// Say what the computer's level does in the fullest way there is room for: its notes, or in brief, or only the first of
// that, or not at all
/** @param {HTMLElement} el  a player's */
function fitNotes(el) {
	const list = el.querySelector(".player-notes");
	const info = LEVEL_INFO[el.dataset.level ?? ""];
	if (!list || !info) { return; }
	for (const notes of [info.notes, info.brief, info.brief.slice(0, 1), []]) {
		list.replaceChildren(...notes.map(note => {
			const item = document.createElement("li");
			item.textContent = note + " ";
			return item;
		}));
		if (el.scrollHeight <= el.clientHeight) { return; }
	}
}
const fitAll = () => Object.values(dom.players).forEach(fitNotes);
// The room changes with the screen and the side panel, and with the controls' text
const resized = new ResizeObserver(fitAll);
resized.observe(dom.playArea);
resized.observe(dom.controls);

/** @param {boolean} on */
function setLevelNotesShown(on) {
	document.body.classList.toggle("hide-level-notes", !on);
	fitAll();
}

// (signing in or out, or a new name)
onAccount(() => { if (lastView) { drawPlayers(lastView); } });

export { drawPlayers, setLevelNotesShown };
