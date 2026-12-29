"use strict";

// Drawing the page. Everything here only reads the game state and the page state it is given;
// what happens on clicks lives in controller.js. Each part of the page has its own module:
//   board-view.js    the board's squares, pieces and highlights
//   status-view.js   the status bar by the board: prompt and the two side buttons
//   players-view.js  the players' names by the board, and how the computer plays
//   history-view.js  the History tab
//   panels-view.js   the captured pieces (in the History tab)
//   computer-view.js  the Computer tab
//   multiplayer-view.js  the Multiplayer tab
// and dom.js finds the page's elements for them.

import { drawBoard } from "./board-view.js";
import { drawStatus, HINT_NAMES } from "./status-view.js";
import { drawPlayers } from "./players-view.js";
import { drawHistory } from "./history-view.js";
import { drawPanels } from "./panels-view.js";
import { drawMultiplayer } from "./multiplayer-view.js";
import { drawComputer } from "./computer-view.js";
import { dom } from "./dom.js";
import { HINT_LEVELS } from "../shared/protocol.js";

// Redraw everything. view = {
//   game:        the game state being shown
//   state:       the click-flow state ("clear", "move0", "showPartialMove", ... see controller.js)
//   squares:     8 x 8 SquareViews
//   start, end:  [r,c] of the move being made, or [] (while dragging, end is the square it would go to)
//   draggable:   the colour whose pieces a press can drag now (style.css 7.8), or null
//   drag:        null, or while a piece is dragged (controller.js): { over: it is over a square it can move to
//                (never at the None hint level), question: the move there is ambiguous (asked on the drop) or null,
//                intoCheck: the move there leaves the mover in check }
//   restage:     [[r,c]...]: while a move is staged, the squares a click moves its piece to instead of cancelling
//   pcAttackers: [[r,c]...]: while choosing potential-check attackers, the pieces a click adds (any other cancels)
//   arrows:      { last, current }: each [[r,c], [r,c]] or null: the last move played, and the move being made
//   mateSquares: [[r,c]...]: at checkmate (Captures hint level), the attacked squares: the king's and round it
//   replayNumber: -1, or the replay position (see controller.js)
//   record:      the game record for the History tab, one ply per line (array of strings)
//   multiplayer: null in single player; in a multiplayer game, its code, your colour and the connections
//                (controller.js ui.multiplayer)
//   computer:    null unless playing the computer; else your colour, its level, whether it is thinking, and whether the game is over
//                (controller.js ui.computer)
//   review:      null unless reviewing a saved game; else when it was played and whether it has been played on from
//                (controller.js ui.review)
//   pcRule:      whether the player can declare potential checks (controller.js pcRule)
//   pcSetting:   the Settings tab's Potential Check switch (controller.js ui.potentialCheck)
//   tour:        the demo play-through is driving the board (tour.js): the side buttons can't be pressed
//   before:      the game state at the start of the turn: the board shows the types the move being made has ruled
//                out, faded, until it is submitted. While stepping through the history, the state before the ply
//                shown (so the types that ply ruled out are faded), or null at the start.
//   hintLevel:   how much the board shows before Submit (protocol.js HINT_LEVELS; controller.js hintLevel): below
//                "moves" no move markers, below "captures" captures not in their own colour
//   hideCollapses: the None hint level, during a turn: pieces show the types they had at its start (view.before)
//   showFinal:   while stepping through the history, circle the types each uncollapsed piece still has at the end of the record
//   animate:     slide the pieces that moved since the last draw (board-view.js); only for a move in live play
// }
function render(view) {
	drawStatus(view);
	drawPlayers(view);
	drawHistory(view);
	drawBoard(view);
	drawPanels(view);
	drawMultiplayer(view);
	drawComputer(view);
	drawSettings(view);
}

// The Settings tab's Potential Check switch: a multiplayer game, or one against the computer, always uses the rule,
// so the switch shows it on and can't be changed until the game is over. It shows the player's own choice again afterwards.
// The Hint Level slider likewise shows a multiplayer game's level (or the demo's).
// The Black's view switch: a multiplayer game shows the player's own side at the bottom, so it can't be changed either.
function drawSettings(view) {
	const input = dom.settings.potentialCheck;
	const opponent = view.multiplayer !== null || view.computer !== null;
	input.disabled = opponent;
	input.checked = opponent ? true : view.pcSetting;
	dom.settings.blackView.disabled = opponent;
	// Hint Level: the level in use, which in a multiplayer game is the game's (and the demo's is every hint).
	// Otherwise the player's own. The demo's can't be changed, nor a multiplayer
	// game's while not connected to it; while connected the slider asks the opponent (controller.js requestHintLevel),
	// staying at the level asked for until they answer, and the request shows under it, with Withdraw for this player's own.
	const mp = view.multiplayer;
	const request = mp?.hintRequest ?? null;
	const slider = dom.settings.hintLevel;
	slider.disabled = view.tour || (mp !== null && (mp.phase != "playing" || mp.connection != "connected" || (mp.rated && mp.opponent != "waiting")));
	if (!slider.matches(":active")) { // (not while it's being dragged)
		slider.value = String(HINT_LEVELS.indexOf(request?.mine ? request.level : view.hintLevel));
	}
	drawHintLevel();
	dom.settings.hintRequest.hidden = request === null;
	dom.settings.hintWithdraw.hidden = !request?.mine;
	dom.settings.hintRequestText.textContent = request === null ? ""
		: request.mine ? "Asked your opponent to change to " + HINT_NAMES[request.level] + ". Until they agree, the game stays at " + HINT_NAMES[view.hintLevel] + "."
		: "Your opponent asks to change to " + HINT_NAMES[request.level] + ": answer by the board.";
}

// What each hint level shows, under the slider
const HINT_NOTES = {
	none: "No hints: where a piece can go, and what the move collapses, show only once it is submitted.",
	collapses: "Shows what the move being made collapses, but doesn't mark where a piece can go.",
	moves: "Shows the collapses and where a piece can go, but doesn't pick out captures.",
	captures: "Every hint: collapses, where a piece can go, and captures in their own colour.",
};

// The Hint Level slider's position: the level's name under it, and what it shows
function drawHintLevel() {
	const { hintLevel: slider, hintLevelName, hintLevelNote } = dom.settings;
	const level = HINT_LEVELS[Number(slider.value)];
	const name = level[0].toUpperCase() + level.slice(1);
	slider.setAttribute("aria-valuetext", name);
	hintLevelName.textContent = name;
	hintLevelNote.textContent = HINT_NOTES[level];
}

// Show a message just above the status bar for a few seconds (style.css hides the element while it is empty)
const DEBUG_SHOW_MS = 6000;
let debugTimer;
function debugPrint(txt) {
	dom.debug.innerText = txt;
	clearTimeout(debugTimer);
	debugTimer = setTimeout(() => { dom.debug.innerText = ""; }, DEBUG_SHOW_MS);
}

export { render, debugPrint, drawHintLevel };
