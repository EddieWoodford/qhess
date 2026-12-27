"use strict";

// The Multiplayer tab. It shows one of three sections:
//   #mpStart  not in a multiplayer game: start one (choosing a colour) or join one with a code
//   #mpGame   in a game: its code, link and QR code for a friend to join with, your colour, and how the
//             connections are
//   #mpEnded  the game is over or couldn't be joined: why, and a button back to single player
// The buttons are wired up in main.js.

import { dom } from "./dom.js";
import { joinLink, qrSvg } from "./join-link.js";
import { ratingText } from "./status-view.js";

// When a rated game's turn has this many seconds left, it is said under the board too
const HURRY_S = 120;

const COLOR_NAMES = { w: "White", b: "Black" };

// This computer's address on the network, for links made on a localhost page (join-link.js networkHost)
let knownNetworkHost = null;
function setNetworkHost(host) {
	knownNetworkHost = host;
}

// The link the QR code was last drawn for, so it is only drawn again when the link changes
/** @type {string | null} */
let drawnLink = null;

// The join link of the game being shown, or null before it has a code
function currentJoinLink(mp) {
	return mp?.code ? joinLink(mp.code, globalThis.location, knownNetworkHost) : null;
}

function drawInvite(mp) {
	const els = dom.mp;
	const link = currentJoinLink(mp);
	els.invite.hidden = !link || mp.opponent != "waiting";
	if (link == drawnLink) { return; }
	drawnLink = link;
	els.link.textContent = link ?? "";
	els.link.href = link ?? "";
	els.qr.innerHTML = link ? qrSvg(link) : "";
}

// view: see render.js. view.multiplayer is null in single player, else controller.js ui.multiplayer.
function drawMultiplayer(view) {
	const mp = view.multiplayer;
	const els = dom.mp;
	const phase = mp ? mp.phase : "none";
	els.start.hidden = phase != "none";
	els.game.hidden = phase != "playing" && phase != "connecting";
	els.ended.hidden = phase != "ended" && phase != "left";
	els.tabTitle.classList.toggle("mp-live", phase == "playing");
	if (!mp) { return; }

	els.code.textContent = mp.code ?? "…";
	els.code.hidden = els.codeLabel.hidden = mp.bot !== null; // (nobody else can join)
	els.ratedNote.hidden = !mp.rated;
	drawTime(mp);
	els.leave.textContent = mp.rated && mp.opponent != "waiting" && !mp.result ? "Give up and leave" : "Leave game";
	drawInvite(mp);
	els.color.textContent = mp.color ? COLOR_NAMES[mp.color] : "…";
	const opponent = mp.color && mp.players[mp.color == "w" ? "b" : "w"];
	const status = {
		waiting: "not joined yet",
		connected: "connected",
		disconnected: mp.rated && !mp.result ? "disconnected (they lose if they aren't back in 5 minutes)" : "disconnected (their seat is kept for them)",
	}[mp.opponent] ?? "";
	els.opponent.textContent = opponent ? opponent.name + " (" + opponent.rating + ")" + (mp.bot ? "" : ", " + status) : status;
	els.connection.textContent = mp.connection == "connected" ? "connected" : "reconnecting…";
	els.connection.classList.toggle("mp-problem", mp.connection != "connected");
	els.opponent.classList.toggle("mp-problem", mp.opponent == "disconnected");

	let message;
	if (phase == "connecting" && mp.serverStarting) {
		message = "Starting the multiplayer server. It sleeps when nobody is playing, so this can take up to a minute…";
	} else if (phase == "connecting") {
		message = "Connecting to the server…";
	} else if (mp.opponent == "waiting") {
		message = "Your friend can join with the code, the link or the QR code. The game starts when they join.";
	} else if (mp.result) {
		message = "The game is over. " + ratingText(mp) + ".";
	} else {
		message = "Playing. Your side is at the bottom of the board.";
	}
	els.message.textContent = message;
	els.endedText.textContent = phase == "left" ? "You left the game." : (mp.message || "The game has ended.") + (mp.result ? " " + ratingText(mp) + "." : "");
}

// A rated game: how long the side to move has left, counting down
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timeTimer;
function drawTime(mp) {
	clearTimeout(timeTimer);
	const left = mp.turnEnds === null || mp.phase != "playing" ? null : Math.max(0, Math.ceil((mp.turnEnds - Date.now()) / 1000));
	dom.mp.time.hidden = dom.turnTime.hidden = left === null;
	if (left === null) { return; }
	const text = Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0");
	dom.mp.time.textContent = "Time left for this turn: " + text;
	// Under the board, only once it is running out
	dom.turnTime.hidden = left > HURRY_S;
	dom.turnTime.textContent = text + " left";
	if (left > 0) { timeTimer = setTimeout(() => drawTime(mp), 1000); }
}

export { drawMultiplayer, setNetworkHost, currentJoinLink };
