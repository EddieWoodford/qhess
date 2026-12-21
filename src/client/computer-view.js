"use strict";

// The Computer tab. It shows one of two sections:
//   #cpStart  not playing the computer: choose your colour and the level, and start
//   #cpGame   playing it: your colour, the level, whether it is thinking, and what the search for its last move
//             found (searchText); a button to stop
// The buttons are wired up in main.js.

import { dom } from "./dom.js";
import { MATE } from "../engine/ai/search.js";

const COLOR_NAMES = { w: "White", b: "Black" };
const LEVEL_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

// view: see render.js. view.computer is null unless playing the computer, else controller.js ui.computer.
function drawComputer(view) {
	const cp = view.computer;
	const els = dom.cp;
	els.start.hidden = cp !== null;
	els.game.hidden = cp === null;
	els.tabTitle.classList.toggle("mp-live", cp !== null);
	els.play.disabled = view.multiplayer !== null; // (leave the multiplayer game first)
	if (cp === null) { return; }
	els.color.textContent = COLOR_NAMES[cp.color];
	els.level.textContent = LEVEL_NAMES[cp.level] ?? cp.level;
	els.status.textContent = cp.thinking ? "thinking…" : view.game.result ? "the game is over" : "waiting for your move";
	els.search.textContent = cp.search ? searchText(cp.search) : "";
}

const plural = (n, word) => n + " " + word + (n == 1 ? "" : "s");

// What the search for the computer's last move found, for the player: how far ahead it looked, how long it took
// (and whether it had started on your turn: pondering), or that it came from its opening book, and how it rates
// the position for you. Its score is in centipawns for itself; MATE - n is a mate it sees in n plies (n: from its
// move, so its own mates are odd).
/** @param {{ depth: number, score: number, ms: number, pondered: boolean, book?: boolean }} search */
function searchText({ depth, score, ms, pondered, book = false }) {
	const looked = book ? "Its last move: from its opening book. "
		: "Its last move: looked " + plural(depth, "move") + " ahead in " + (ms / 1000).toFixed(1) + " s"
		+ (pondered ? ", having started on your turn" : "") + ". ";
	if (Math.abs(score) >= MATE - 1000) {
		const moves = Math.ceil((MATE - Math.abs(score)) / 2);
		return looked + (score > 0 ? "It sees checkmate for itself in " : "It sees that you can checkmate it in ") + plural(moves, "move") + ".";
	}
	const pawns = -score / 100; // for you
	const rating = Math.abs(pawns) < 0.5 ? "about even" : (pawns > 0 ? "+" : "") + pawns.toFixed(1) + " pawns for you";
	return looked + "It rates the position " + rating + ".";
}

export { drawComputer, searchText, COLOR_NAMES, LEVEL_NAMES };
