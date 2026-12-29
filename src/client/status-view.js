"use strict";

// The status bar by the board: the prompt (whose turn it is and what to do next), and the two side buttons.

import { oppColor, getPieces } from "../engine/state.js";
import { findChecks, findPotentialKings } from "../engine/check.js";
import { coords2text } from "../engine/utils.js";
import { dom, setVisible } from "./dom.js";

// What the status bar shows at each step of the turn (the controller.js STATE).
//   prompt:   what to do, shown after whose turn it is (and any check)
//   button1, button2: the side buttons' labels, or null to hide the button.
//             controller.js sideButton1Action / sideButton2Action decide what a click does.
// A value can be a function of ctx (see statusContext) when it depends on the position.
// Until a move is staged, the Submit button's place offers Surrender instead; not in the demo play-through, which
// never surrenders (it would flash up before and after each of its moves).
const SURRENDER = ctx => ctx.tour ? null : "Surrender";
const ADD_PC = "Add Potential Check"; // or in short: SHORT_LABELS
const STEPS = {
	move0: {
		prompt: ctx => ctx.pcRule ? "Add Potential Check?" : "Pass to white",
		button1: ctx => ctx.pcRule ? ADD_PC : null,
		button2: "Pass to white",
	},
	clear: {
		prompt: "Select piece to move",
		button1: ctx => ctx.inPotentialCheck ? "Declare 'Not a King'" : null,
		button2: SURRENDER,
	},
	highlightPotentialMoves: {
		prompt: "Select piece to move",
		button1: null,
		button2: SURRENDER,
	},
	showPartialMove: {
		prompt: "Select destination",
		button1: null,
		button2: SURRENDER,
	},
	// (ctx.drag: see render.js)
	dragging: {
		prompt: ctx => !ctx.drag?.over ? "Drop on a square it can move to"
			: ctx.drag.intoCheck ? "Invalid - moves into check"
			: ctx.drag.question ? "Drop here, then answer: " + ctx.drag.question
			: "Drop here, then Submit",
		button1: null,
		button2: null,
	},
	showCompleteMove: {
		prompt: ctx => ctx.canAddPC ? "Add Potential Check / Submit" : "Submit",
		button1: ctx => ctx.canAddPC ? ADD_PC : null,
		button2: "Submit",
	},
	invalidMoveIntoCheck: {
		// Names the squares, e.g. "Invalid - moved into check: e2 attacking f1"
		prompt: ctx => "Invalid - moved into check" + (ctx.intoCheckAttackers.length > 0
			? ": " + ctx.intoCheckAttackers.join(", ") + " attacking " + ctx.intoCheckKing
			: ""),
		button1: null,
		button2: "Cancel",
	},
	selectPCKing: {
		prompt: "Select King to attack",
		button1: null,
		button2: null,
	},
	selectPCAttackers: {
		// Names the squares, e.g. "Select pieces attacking f1", then "e2, h5 attacking f1. Submit, or add another"
		prompt: ctx => ctx.pcAttackers.length == 0
			? "Select pieces attacking " + ctx.pcKing
			: ctx.pcAttackers.join(", ") + " attacking " + ctx.pcKing + ". Submit, or add another",
		button1: null,
		button2: ctx => ctx.hasPCAttackers ? "Submit" : null,
	},
	// Checkmate, stalemate or surrender. The side to move is the one that lost.
	gameOver: {
		prompt: ctx => ctx.result == "stalemate"
			? "Stalemate: the game is a draw"
			: (ctx.result == "resigned" ? "Surrendered" : "Checkmate") + ": " + (ctx.toMove == "w" ? "Black" : "White") + " wins",
		button1: null,
		button2: null,
	},
	// Multiplayer, while the player can't move
	waitJoin: {
		prompt: ctx => ctx.multiplayer?.phase == "playing" ? "Waiting for your friend to join" : "Connecting…",
		button1: null,
		button2: null,
	},
	waitOpponent: {
		prompt: ctx => ctx.multiplayer?.bot ? "The computer is thinking…" : ctx.multiplayer?.opponent == "disconnected" ? "Opponent disconnected, waiting for them to come back" : "Waiting for your opponent",
		button1: null,
		button2: null,
	},
	// Against the computer, while it thinks
	waitComputer: {
		prompt: "The computer is thinking…",
		button1: null,
		button2: null,
	},
	sendingMove: {
		prompt: "Sending your move…",
		button1: null,
		button2: null,
	},
	multiplayerOver: {
		prompt: ctx => ctx.multiplayer?.message || "The game has ended",
		button1: null,
		button2: null,
	},
};

// While stepping through the history, the buttons are replaced by this: play on from the position shown (the later
// moves are dropped), or go back to the game as it was. At the newest move the two do the same, but both stay, so
// the way back to the game is always where it was.
const REPLAY = { button1: "Resume from here", button2: "Back to game" };
// ... and in a multiplayer game, where resuming from an earlier position asks the opponent first (once there is one)
const REPLAY_MULTIPLAYER = {
	button1: ctx => ctx.multiplayer?.phase == "playing" && ctx.multiplayer.opponent != "waiting" && !ctx.multiplayer.rated ? "Resume from here" : null,
	button2: "Back to game",
};

// ... and reviewing a saved game: there is no game to go back to until it has been resumed, and none to resume at the
// end of one that is over
const REPLAY_REVIEW = {
	button1: ctx => ctx.result ? null : "Resume from here",
	button2: ctx => ctx.reviewResumed ? "Back to game" : null,
};

// While a rewind request is open (multiplayer only), the prompt and buttons are about it instead.
// The asked player is shown the position the opponent wants to go back to (controller.js multiplayerEvent).
const movesText = n => n + (n == 1 ? " move" : " moves");
const REWIND_ASKED = {
	prompt: ctx => "Your opponent wishes to rewind to the position shown, undoing " + movesText(ctx.multiplayer.rewind.undo) + ". Agree?",
	button1: "Agree",
	button2: "Decline",
};
const REWIND_WAITING = {
	prompt: ctx => "Asked your opponent to rewind, undoing " + movesText(ctx.multiplayer.rewind.undo) + ". Waiting for their answer",
	button1: "Withdraw",
	button2: ctx => ctx.replaying ? "Back to game" : null,
};

// The hint levels as the page names them (protocol.js HINT_LEVELS), with what each shows, in short
const HINT_NAMES = {
	none: "None (no hints)",
	collapses: "Collapses (collapses only)",
	moves: "Moves (collapses and moves)",
	captures: "Captures (all hints)",
};

// While the opponent asks to change the hint level (multiplayer only, and no rewind request open), the prompt and
// buttons are about it. The asker plays on: their request shows in the Settings tab (render.js drawSettings).
const HINT_ASKED = {
	prompt: ctx => "Your opponent asks to change the hint level to " + HINT_NAMES[ctx.multiplayer.hintRequest.level] + ". Agree?",
	button1: "Agree",
	button2: "Decline",
};

// The facts about the position that the prompt and buttons depend on.
// pcRule: whether the player can declare potential checks (the Settings tab's switch; controller.js pcRule).
function statusContext(game, state, multiplayer, pcRule, drag) {
	// The checks to describe in the prompt. While the side to move is declaring a potential check, these
	// describe the side being checked.
	let checks = { autoCheck: game.autoCheck, potCheck: game.potCheck };
	if (game.pcKing >= 0 && game.pcColor == oppColor(game.turnColor)) {
		checks = findChecks(game, game.pcColor);
	}
	// The potential check being declared: the king's square and its attackers', e.g. "f1" and ["e2"]
	const declared = state == "selectPCAttackers" ? findChecks(game, oppColor(game.turnColor)) : null;
	// The check the mover has walked into: their king's square and its attackers'
	const intoCheck = state == "invalidMoveIntoCheck" ? findChecks(game, game.turnColor) : null;
	return {
		multiplayer,
		drag,
		intoCheckKing: intoCheck ? coords2text(intoCheck.kingCoords) : "",
		intoCheckAttackers: intoCheck ? intoCheck.attackerCoords.map(coords2text) : [],
		pcKing: declared ? coords2text(declared.kingCoords) : "",
		pcAttackers: declared ? declared.attackerCoords.map(coords2text) : [],
		checks,
		result: game.result,
		toMove: game.turnColor,
		pcRule,
		inPotentialCheck: checks.potCheck,
		canAddPC: pcRule && state == "showCompleteMove" && !hasCollapsedKing(game, oppColor(game.turnColor))
			&& findPotentialKings(game).length > 0,
		hasPCAttackers: declared !== null && declared.attackerCoords.length > 0,
	};
}

// Has `color` a piece on the board known to be its king? Then there is no Add PC against it (the engine would
// still accept a potential check on it, as older game records have them).
function hasCollapsedKing(game, color) {
	return getPieces(game, color).some(p => p.captured == -1 && p.waves() == "K");
}

// The start of the prompt: whose turn it is, and any check against them, e.g. "White · Check"
function promptHeading(game, checks) {
	const parts = [game.turnColor == "w" ? "White" : "Black"];
	if (game.turnNumber == 0) {
		parts.push("Move 0");
	}
	if (checks.autoCheck) {
		parts.push("Check");
	}
	if (checks.potCheck) {
		parts.push("Potential Check");
	}
	return parts.join(" · ");
}

// Show a side button with this label, or hide it (label null). A hidden button keeps its place.
function setButton(button, label) {
	setVisible(button, label !== null);
	if (label !== null) {
		button.dataset.label = label;
		fitLabel(button);
	}
}

// What a side button says instead where its label doesn't fit on one line
/** @type {Record<string, string>} */
const SHORT_LABELS = { [ADD_PC]: "Add PC" };
const measure = /** @type {CanvasRenderingContext2D} */ (document.createElement("canvas").getContext("2d"));

// Write the button's label, in short if need be. The button's width is the layout's, whatever it says (style.css 6.1).
/** @param {HTMLElement} button */
function fitLabel(button) {
	const label = button.dataset.label ?? "";
	let text = label;
	if (SHORT_LABELS[label]) {
		const style = getComputedStyle(button);
		measure.font = style.font;
		const room = button.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		if (measure.measureText(label).width > room) { text = SHORT_LABELS[label]; }
	}
	if (button.innerText != text) { button.innerText = text; }
	button.title = text == label ? "" : label;
}
const resized = new ResizeObserver(entries => {
	for (const { target } of entries) {
		const button = /** @type {HTMLElement} */ (target);
		if (SHORT_LABELS[button.dataset.label ?? ""]) { fitLabel(button); }
	}
});
resized.observe(dom.sideButton1);

// The two side buttons are together as wide as the board (style.css 6.1). They go one above the other where there is height
// to spare for it: where the board stays as big
function fitButtons() {
	const boardSize = stacked => {
		dom.statusButtons.classList.toggle("stacked", stacked);
		return dom.board.getBoundingClientRect().width;
	};
	const side = boardSize(false);
	if (boardSize(true) < side - 0.5) { boardSize(false); }
	dom.playArea.style.setProperty("--board-width", dom.board.offsetWidth + "px");
}
const roomChanged = new ResizeObserver(fitButtons);
for (const el of [dom.playArea, dom.board, dom.controls]) { roomChanged.observe(el); }

// view: see render.js
function drawStatus(view) {
	const game = view.game;
	const step = STEPS[view.state];
	const ctx = statusContext(game, view.state, view.multiplayer, view.pcRule, view.drag);
	const value = v => typeof v == "function" ? v(ctx) : v;

	let heading = promptHeading(game, ctx.checks);
	if (view.multiplayer?.color && view.replayNumber == -1) {
		heading += game.turnColor == view.multiplayer.color ? " (you)" : view.multiplayer.bot ? " (computer)" : " (opponent)";
	} else if (view.computer && view.replayNumber == -1) {
		heading += game.turnColor == view.computer.color ? " (you)" : " (computer)";
	}
	const prompt = document.createElement("span");
	prompt.className = "prompt-who";
	prompt.textContent = heading;
	const rewind = view.multiplayer?.rewind;
	const hintRequest = view.multiplayer?.hintRequest;
	const requestStep = rewind ? (rewind.mine ? REWIND_WAITING : REWIND_ASKED)
		: hintRequest && !hintRequest.mine ? HINT_ASKED : null;
	ctx.replaying = view.replayNumber > -1;
	ctx.tour = view.tour;
	ctx.reviewResumed = view.review?.resumed;
	dom.prompt.replaceChildren(prompt, " — " + value((requestStep ?? step).prompt));
	// Shown even without the Settings tab's Move helper text: what the opponent asks, or why the game ended
	dom.prompt.classList.toggle("needed", requestStep !== null || step === STEPS.multiplayerOver);

	drawMultiplayerBadge(view.multiplayer, view.review);

	const buttons = requestStep ?? (view.replayNumber > -1 ? (view.multiplayer ? REPLAY_MULTIPLAYER : view.review ? REPLAY_REVIEW : REPLAY) : step);
	setButton(dom.sideButton1, value(buttons.button1));
	setButton(dom.sideButton2, value(buttons.button2));
	// During the demo play-through the buttons show what the player would press, but the tour presses them
	dom.sideButton1.disabled = dom.sideButton2.disabled = view.tour;
	// The same cursors as the board's (style.css 7.2), so the tick and cross on the squares are easy to learn
	dom.sideButton2.classList.toggle("submitOnClick", buttons === step && dom.sideButton2.innerText == "Submit");
	dom.sideButton2.classList.toggle("cancelOnClick", buttons === step && dom.sideButton2.innerText == "Cancel");

	drawGameOver(view);
}

// What a rated game did to the player's rating: "Your rating: 1000 → 1021", or "" if it isn't over
/** @param {any} mp  controller.js ui.multiplayer */
function ratingText(mp) {
	if (!mp?.result) { return ""; }
	const change = mp.result.ratings?.[mp.color];
	return change ? "Your rating: " + Math.round(change.before) + " → " + Math.round(change.after) : "This game didn't change your rating";
}

// The banner over the board when the game has ended (style.css 7.6). It isn't shown while stepping through the
// history, and once clicked away it stays away until the game changes.
/** @type {string | null | undefined} */
let gameOverDismissed = null; // the history of the game whose banner was clicked away
dom.gameOver.addEventListener("click", () => {
	gameOverDismissed = dom.gameOver.dataset.history;
	dom.gameOver.hidden = true;
});

function drawGameOver(view) {
	const game = view.game;
	const show = view.state == "gameOver" && view.replayNumber == -1 && game.history !== gameOverDismissed;
	dom.gameOver.hidden = !show;
	if (!show) { return; }
	const won = game.result != "stalemate"; // checkmate or surrender: the side to move lost
	dom.gameOver.dataset.history = game.history;
	dom.gameOver.classList.toggle("checkmate", won);
	dom.gameOver.classList.toggle("draw", !won);
	dom.gameOverTitle.textContent = game.result == "resigned" ? "Surrender" : won ? "Checkmate" : "Draw";
	dom.gameOverDetail.textContent = won ? (game.turnColor == "w" ? "Black" : "White") + " wins" : "Stalemate";
	const rating = ratingText(view.multiplayer);
	if (rating) { dom.gameOverDetail.textContent += ". " + rating; }
}

// The line above the prompt in a multiplayer game: the code, your colour, and how the connections are.
// Reviewing a saved game: when it was played. (Who is playing is by the board: players-view.js)
function drawMultiplayerBadge(mp, review) {
	const badge = dom.mpBadge;
	badge.hidden = !mp && !review;
	if (review) {
		badge.textContent = (review.resumed ? "New branch of the game of " : "Reviewing the game of ")
			+ new Date(review.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
		badge.classList.remove("mp-badge-problem");
		return;
	}
	if (!mp) { return; }
	const parts = [mp.rated ? "Rated" : "Multiplayer"];
	if (mp.code && mp.opponent == "waiting") { parts.push(mp.code); }
	if (mp.color) { parts.push("you are " + (mp.color == "w" ? "White" : "Black")); }
	if (mp.code && mp.opponent != "waiting" && !mp.bot) { parts.push(mp.code); }
	let problem = "";
	if (mp.phase == "playing") {
		if (mp.connection == "reconnecting") {
			problem = "reconnecting…";
		} else if (mp.opponent == "disconnected") {
			problem = "opponent disconnected";
		} else if (mp.opponent == "waiting") {
			problem = "waiting for opponent";
		}
	} else if (mp.phase == "connecting") {
		problem = mp.serverStarting ? "starting the server (up to a minute)…" : "connecting…";
	} else {
		problem = "game over";
	}
	badge.textContent = parts.join(" · ") + (problem ? " · " + problem : "");
	badge.classList.toggle("mp-badge-problem", problem !== "");
}

export { drawStatus, ratingText, HINT_NAMES };
