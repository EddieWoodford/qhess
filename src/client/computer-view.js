"use strict";

// The Computer tab. It shows one of two sections:
//   #cpStart  not playing the computer: choose your colour and the level, and start
//   #cpGame   playing it: your colour, the level, and whether it is thinking; a button to stop
// The buttons are wired up in main.js. And while playing it, #cpBar, beside the board: who is ahead (whiteLead);
// and #cpSearch, under it: what the search for its last move found (searchText).

import { dom, setVisible } from "./dom.js";
import { MATE } from "../engine/ai/search.js";
import { evaluate } from "../engine/ai/evaluate.js";

const COLOR_NAMES = { w: "White", b: "Black" };
const LEVEL_NAMES = { random: "Random", easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

// What each level does (search.js LEVELS), for the player choosing one
const LEVEL_NOTES = {
	random: [
		"Plays any legal move, chosen at random.",
		"Doesn't look ahead, or mind losing pieces.",
	],
	easy: [
		"Looks only at its own next move, not at your reply.",
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
	],
	medium: [
		"Looks at its next move and your reply.",
		"Always plays the best move it finds.",
		"Doesn't follow a series of captures to its end, so it can misjudge a trade.",
	],
	hard: [
		"Does a set amount of thinking a move, starting on your turn: 3 or 4 seconds on an ordinary laptop.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	],
	expert: [
		"Plays its first moves from an opening book worked out beforehand.",
		"Then does nearly twice as much thinking as Hard, starting on your turn.",
		"Looks ahead as Hard does, but keeps its options open: it avoids giving away what its pieces are.",
	],
};
const LEVEL_ORDER = Object.keys(LEVEL_NAMES); // the slider's positions

// The level the slider is at
const chosenLevel = () => LEVEL_ORDER[Number(dom.cp.slider.value)];

// Choosing a level: its name under the slider picked out, and what it does
function drawLevelChoice() {
	const { slider, levelLabels, levelNotes } = dom.cp;
	const level = chosenLevel();
	slider.setAttribute("aria-valuetext", LEVEL_NAMES[level]);
	[...levelLabels.children].forEach((label, i) => label.classList.toggle("chosen", LEVEL_ORDER[i] == level));
	levelNotes.replaceChildren(...LEVEL_NOTES[level].map(note => {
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
	els.bar.hidden = els.search.hidden = cp === null || view.tour;
	if (cp === null) { return; }
	els.color.textContent = COLOR_NAMES[cp.color];
	els.level.textContent = LEVEL_NAMES[cp.level] ?? cp.level;
	els.status.textContent = cp.thinking ? "thinking…" : view.game.result ? "the game is over" : "waiting for your move";
	// Its figures are about the game as it is now: not while stepping through the history, nor once it's over
	const live = view.replayNumber == -1 && !view.game.result;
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

export { drawComputer, drawLevelChoice, chosenLevel, searchText, COLOR_NAMES, LEVEL_NAMES };
