"use strict";

// The Computer tab. It shows one of two sections:
//   #cpStart  not playing the computer: choose your colour and the level, and start
//   #cpGame   playing it: your colour, the level, and whether it is thinking; a button to stop
// The buttons are wired up in main.js.

import { dom } from "./dom.js";

const COLOR_NAMES = { w: "White", b: "Black" };
const LEVEL_NAMES = { easy: "Easy", medium: "Medium", hard: "Hard" };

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
}

export { drawComputer, COLOR_NAMES, LEVEL_NAMES };
