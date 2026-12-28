"use strict";

// The Computer tab. It shows one of two sections:
//   #cpStart  not playing the computer: choose your colour and the level, and start
//   #cpGame   playing it: your colour, the level, and whether it is thinking; a button to stop, or once the game is over,
//             to choose a new one
// The buttons are wired up in main.js. And while playing it, #cpBar, beside the board: who is ahead (whiteLead);
// and #cpSearch, under it: what the search for its last move found (searchText).

import { dom, setVisible } from "./dom.js";
import { MATE } from "../engine/ai/search.js";
import { evaluate } from "../engine/ai/evaluate.js";
import { LEVEL_INFO, levelName } from "./level-info.js";

const COLOR_NAMES = { w: "White", b: "Black" };
const LEVEL_ORDER = Object.keys(LEVEL_INFO); // the slider's positions

// The level the slider is at
const chosenLevel = () => LEVEL_ORDER[Number(dom.cp.slider.value)];

// Choosing a level: its name under the slider, and its rating and what it does
function drawLevelChoice() {
	const { slider, levelName: nameLine, levelNotes } = dom.cp;
	const { name, elo, notes } = LEVEL_INFO[chosenLevel()];
	slider.setAttribute("aria-valuetext", name);
	nameLine.textContent = name;
	const rating = elo ? "about " + elo + " (" + LEVEL_INFO.random.name + " is 0)." : "0. The other levels are rated against this one.";
	levelNotes.replaceChildren(...["Elo rating: " + rating, ...notes].map(note => {
		const item = document.createElement("li");
		item.textContent = note;
		return item;
	}));
}

// view: see render.js. view.computer is null unless playing the computer, else controller.js ui.computer.
function drawComputer(view) {
	const cp = view.computer;
	const els = dom.cp;
	els.start.hidden = cp !== null;
	els.game.hidden = cp === null;
	els.tabTitle.classList.toggle("mp-live", cp !== null);
	els.play.disabled = view.multiplayer !== null; // (leave the multiplayer game first)
	els.ratedNote.hidden = !view.multiplayer?.bot;
	els.bar.hidden = els.search.hidden = cp === null || view.tour;
	if (cp === null) { return; }
	els.color.textContent = COLOR_NAMES[cp.color];
	els.level.textContent = levelName(cp.level);
	els.status.textContent = cp.thinking ? "thinking…" : cp.over ? "the game is over" : "waiting for your move";
	// Its figures are about the game as it is now: not while stepping through the history, nor once it's over
	const live = view.replayNumber == -1 && !view.game.result;
	els.leave.textContent = cp.over ? "New game" : "Stop playing the computer";
	els.search.textContent = cp.search ? searchText(cp.search) : "";
	setVisible(els.search, live);
	const lead = whiteLead(view, live);
	const sure = Math.abs(lead) >= MATE - 1000;
	// The bar's white share: half when even, 68% when White is 3 pawns ahead, and all of it only for a mate
	const share = sure ? (lead > 0 ? 100 : 0) : Math.min(97, Math.max(3, 100 / (1 + Math.exp(-lead / 400))));
	els.bar.style.setProperty("--white-share", share.toFixed(1) + "%");
	const ahead = (lead > 0 ? "White" : "Black") + (view.game.result ? " has won" : sure ? " can checkmate"
		: " is ahead by " + (Math.abs(lead) / 100).toFixed(1) + " pawns");
	els.bar.title = Math.abs(lead) < 50 ? "About even" : ahead;
	els.bar.setAttribute("aria-label", els.bar.title);
}

// How far ahead White is, in centipawns (MATE: it has won, or will). As the rating that came with the
// computer's last move has it (player.js RATING; search.js steadyRating);
// where there's none (it hasn't moved yet, the page was reloaded, or stepping through the history), a quick
// evaluation of the position, before the move being made.
function whiteLead(view, live) {
	const { game, computer: cp } = view;
	if (game.result) {
		return game.result == "stalemate" ? 0 : game.turnColor == "w" ? -MATE : MATE; // (the side to move lost)
	}
	if (live && cp.search) {
		return cp.color == "b" ? cp.search.rating : -cp.search.rating; // (cp.color: yours; the rating: for the computer)
	}
	const state = live ? view.before ?? game : game;
	const score = evaluate(state, true); // (Expert's scoring, whatever the level)
	return state.turnColor == "w" ? score : -score;
}

const plural = (n, word) => n + " " + word + (n == 1 ? "" : "s");

// What the search for the computer's last move found, for the player: how far ahead it looked, how long it took
// (and whether it had started on your turn: pondering), or that it came from its opening book or was random; and how
// good the position is for you (not as the level sees it: player.js RATING). The rating is in centipawns for the
// computer; MATE - n is a mate it sees in n plies (n: from its
// move, so its own mates are odd).
/** @param {{ depth: number, rating: number, ms: number, pondered: boolean, book?: boolean }} search */
function searchText({ depth, rating: score, ms, pondered, book = false }) {
	const looked = book ? "Computer: played from its opening book. "
		: depth == 0 ? "Computer: played a random move. "
		: "Computer: looked " + plural(depth, "move") + " ahead in " + (ms / 1000).toFixed(1) + " s"
		+ (pondered ? " (and on your turn)" : "") + ". ";
	if (Math.abs(score) >= MATE - 1000) {
		const moves = Math.ceil((MATE - Math.abs(score)) / 2);
		return looked + (score > 0 ? "It can checkmate you in " : "You can checkmate it in ") + plural(moves, "move") + ".";
	}
	const pawns = -score / 100; // for you
	const rating = Math.abs(pawns) < 0.5 ? "about even" : (pawns > 0 ? "+" : "") + pawns.toFixed(1) + " pawns for you";
	return looked + "The position is " + rating + ".";
}

export { drawComputer, drawLevelChoice, chosenLevel, searchText, COLOR_NAMES };
