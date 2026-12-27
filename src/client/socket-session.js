"use strict";

// A multiplayer game session: the same interface as LocalSession (session.js), but the official game is on
// the server (server/rooms.js). The messages are described in src/shared/protocol.js.
//
// It keeps its own copy of the game, built by replaying the moves the server confirms, so the page can show
// it straight away. submitMove checks the move here first, then sends it and returns { ok: true, pending: true }:
// the board waits until the server sends the move back (onChange), or rejects it (onChange with the game as it
// was, and an "error" event).
//
// The connection is looked after here: if it drops, it reconnects by itself (with a growing delay) and resumes
// the seat with the token the server gave, then catches up on any moves it missed. A move that was waiting for
// an answer is sent again; the server recognises it by its number, so it is never played twice.
// The seat is remembered in sessionStorage too, so reloading the page goes back into the game.
//
// Besides the LocalSession interface:
//   start({ create: "w" | "b" | "random", hintLevel, rated, level })  or  start({ join: code })  or  start({ resume: { code, token } })
//   leave()               leave the game (the opponent is told) and close the connection
//   requestRewind(keep)   ask the opponent to take the game back to its first keep moves; { ok } or { ok: false, error }
//   answerRewind(agree)   answer the opponent's rewind request
//   cancelRewind()        withdraw this player's rewind request
//   requestHintLevel(level)  ask the opponent to play on at another hint level (applies at once if nobody has
//                         joined yet); { ok } or { ok: false, error }
//   answerHintLevel(agree)   answer the opponent's hint level request
//   cancelHintLevel()     withdraw this player's hint level request
//   onEvent(listener)     listener(event) for what the page should show:
//                           { type: "status" }    something in info() changed
//                           { type: "result" }    a rated game is over: see info().result
//                           { type: "error", message, fatal }  fatal: the session is over (see info().phase)
//                           { type: "rewindAsked", keep, mine }  a rewind request was made (mine: by this player)
//                           { type: "rewindEnded", result, mine }  ... and is over (protocol.js REWIND); on
//                                                 "agreed" the game has already gone back (onChange)
//                           { type: "hintLevelEnded", result, mine, level }  a hint level request is over
//                                                 (protocol.js HINT_CHANGE); on "agreed" info().hintLevel is level
//   info()                { phase, code, color, opponent, connection, pending, serverStarting, rewind, hintLevel,
//                           hintRequest, rated, bot, players, result, turnEnds }
//                           rated:      whether it changes the players' ratings; bot: the computer's level, or null
//                           players:    { w, b }, each { name, rating } or null (protocol.js "players")
//                           result:     how a rated game ended, with { mine }: "won", "lost" or "drawn" (protocol.js
//                                       "result"), or null
//                           turnEnds:   when the side to move in a rated game runs out of time (Date.now()), or null
//                           hintLevel:  the game's hint level (protocol.js HINT_LEVELS), null until in the game
//                           phase:      "connecting" (first connection, or creating/joining), "playing",
//                                       "ended" (the game is over or couldn't be joined), "left"
//                           serverStarting: still connecting after a few seconds. The hosted server sleeps
//                                       when unused and takes up to a minute to start (server-address.js)
//                           connection: "connected" | "reconnecting"
//                           opponent:   "waiting" | "connected" | "disconnected" (protocol.js OPPONENT)
//                           endedReason: why phase is "ended" (protocol.js ENDED / ERRORS code)
//                           rewind:     the open rewind request, { keep, mine, undo } (undo: how many moves it
//                                       takes back), or null
//                           hintRequest: the open hint level request, { level, mine }, or null
//   pending               the move waiting for the server's answer, or null

import { createInitialState, cloneState } from "../engine/state.js";
import { applyMove } from "../engine/game.js";
import { positionHash } from "../engine/position-hash.js";
import { ENDED, RESULT, ERRORS, REWIND, HINT_CHANGE } from "../shared/protocol.js";
import { socketUrl, usesHostedServer } from "./server-address.js";

const STORAGE_KEY = "qhess.multiplayer";
const PING_MS = 10000;           // send a keep-alive this often
const SILENCE_MS = 25000;        // no message at all for this long: treat the connection as lost
const RETRY_MS = [500, 1000, 2000, 4000, 8000]; // delays between reconnect attempts (the last one repeats)
const SLOW_START_MS = 3000;      // still connecting after this long: say the server is starting
// How long to keep trying to create or join a game before giving up. The hosted server can take up to a
// minute to wake; a server on this computer or network is either there or not.
const HOSTED_START_WAIT_MS = 90000;
const LOCAL_START_WAIT_MS = 5000;

// sessionStorage, or a stand-in when there isn't one (Node, or storage blocked)
function defaultStorage() {
	try {
		if (globalThis.sessionStorage) {
			return globalThis.sessionStorage;
		}
	} catch {
		// blocked
	}
	const items = new Map();
	return {
		getItem: k => items.has(k) ? items.get(k) : null,
		setItem: (k, v) => items.set(k, String(v)),
		removeItem: k => items.delete(k),
	};
}

// The seat saved by the last game in this tab ({ code, token }), or null
function savedSeat(storage = defaultStorage()) {
	try {
		const seat = JSON.parse(storage.getItem(STORAGE_KEY));
		return seat && typeof seat.code == "string" && typeof seat.token == "string" ? seat : null;
	} catch {
		return null;
	}
}

class SocketSession {
	// options: url (websocket address), storage (like sessionStorage), WebSocket (the class to use),
	// startWaitMs (how long to keep trying to create or join a game)
	constructor(options = {}) {
		this.url = options.url ?? socketUrl();
		this.startWaitMs = options.startWaitMs ?? (usesHostedServer() ? HOSTED_START_WAIT_MS : LOCAL_START_WAIT_MS);
		this.serverStarting = false;
		this.startTimers = {};   // slow and giveUp: only while first getting into the game
		this.storage = options.storage ?? defaultStorage();
		this.WebSocketClass = options.WebSocket ?? globalThis.WebSocket;
		this.listeners = [];
		this.eventListeners = [];
		this.ws = null;
		this.phase = "connecting";
		this.connection = "reconnecting";
		this.opponent = "waiting";
		this.code = null;
		this.token = null;
		this.color = null;
		this.rated = false;
		/** @type {string | null} */
		this.bot = null;
		/** @type {import("../shared/protocol.js").Players} */
		this.players = { w: null, b: null };
		/** @type {{ winner: "w" | "b" | null, reason: string, ratings: any } | null} */
		this.result = null;
		/** @type {number | null} */
		this.turnEnds = null;
		this.hintLevel = null;   // the game's hint level, from the server
		this.endedReason = null;
		this.pending = null;     // { seq, move }
		this.rewind = null;      // the open rewind request: { keep, by }
		this.hintRequest = null; // the open hint level request: { level, by }
		/** @type {import("../shared/protocol.js").ClientMessage | null} */
		/** @type {string | null} */
		this.id = null;          // the game's id among the saved ones (protocol.js welcome)
		this.request = null;     // what to send once connected: create / join / resume
		this.retries = 0;
		this.timers = {};
		// The game so far, played from the server's moves (see useMoves)
		/** @type {import("../engine/state.js").GameState} */
		this.state = createInitialState();
		/** @type {import("../shared/protocol.js").Move[]} */
		this.moves = [];
		// When the browser says the network is back, reconnect now rather than at the next retry
		this.onOnline = () => {
			if (this.timers.retry) {
				this.retries = 0;
				this.connect();
			}
		};
		globalThis.addEventListener?.("online", this.onOnline);
	}

	////////////////////////////////
	// The LocalSession interface
	////////////////////////////////

	getState() {
		return cloneState(this.state);
	}

	onChange(listener) {
		this.listeners.push(listener);
	}

	// A multiplayer game can't be restarted from one side
	reset() {}

	submitMove(move) {
		if (this.phase != "playing") {
			return { ok: false, error: "Not in a game" };
		}
		if (this.pending) {
			return { ok: false, error: "Still sending the last move" };
		}
		if (this.state.turnColor != this.color) {
			return { ok: false, error: "It's not your turn" };
		}
		if (this.opponent == "waiting") {
			return { ok: false, error: "Wait for your opponent to join" };
		}
		if (this.rewind?.by == this.color) {
			return { ok: false, error: "Withdraw your rewind request first" };
		}
		// Check it here first (on a copy), so an impossible move never leaves the page
		const result = applyMove(cloneState(this.state), move);
		if (!result.ok) {
			return result;
		}
		this.pending = { seq: this.moves.length, move: plainMove(move) };
		this.sendPending();
		this.emit({ type: "status" });
		return { ok: true, pending: true };
	}

	////////////////////////////////
	// Starting and leaving
	////////////////////////////////

	start(request) {
		if (request.resume) {
			this.request = { type: "resume", code: request.resume.code, token: request.resume.token };
		} else if (request.join !== undefined) {
			this.request = { type: "join", code: request.join };
		} else {
			this.request = { type: "create", color: request.create, hintLevel: request.hintLevel ?? "captures",
				...(request.rated ? { rated: true, ...(request.level ? { level: request.level } : {}) } : {}) };
		}
		this.startTimers.slow = setTimeout(() => {
			if (this.phase != "connecting") { return; }
			this.serverStarting = true;
			this.emit({ type: "status" });
		}, SLOW_START_MS);
		if (this.request.type != "resume") {
			// Never got into the game: give up rather than retrying a create or join for ever. (A resume keeps
			// trying: the seat is kept on the server.)
			this.startTimers.giveUp = setTimeout(() => this.giveUp(), this.startWaitMs);
		}
		this.connect();
	}

	giveUp() {
		if (this.phase != "connecting") { return; }
		this.endedReason = "unreachable";
		const message = usesHostedServer()
			? "Couldn't reach the Qhess server. Please try again in a minute."
			: "Couldn't reach the Qhess server. Multiplayer needs the page to be opened from it (start.bat).";
		this.emit({ type: "error", message, fatal: true });
		this.finish("ended");
	}

	clearStartTimers() {
		clearTimeout(this.startTimers.slow);
		clearTimeout(this.startTimers.giveUp);
		this.startTimers = {};
		this.serverStarting = false;
	}

	leave() {
		if (this.phase == "left") { return; }
		this.send({ type: "leave" });
		this.finish("left");
	}

	////////////////////////////////
	// Rewinding
	////////////////////////////////

	requestRewind(keep) {
		if (this.phase != "playing" || this.connection != "connected") {
			return { ok: false, error: "Not connected to the game" };
		}
		if (this.opponent == "waiting") {
			return { ok: false, error: "Wait for your opponent to join" };
		}
		if (this.rated) {
			return { ok: false, error: "A rated game can't be rewound" };
		}
		if (this.pending) {
			return { ok: false, error: "Still sending the last move" };
		}
		if (!Number.isInteger(keep) || keep < 0 || keep >= this.moves.length) {
			return { ok: false, error: "That's the position now" };
		}
		this.send({ type: "rewind", keep });
		return { ok: true };
	}

	answerRewind(agree) {
		this.send({ type: "rewindAnswer", agree: agree === true });
	}

	cancelRewind() {
		this.send({ type: "rewindCancel" });
	}

	////////////////////////////////
	// Changing the hint level
	////////////////////////////////

	requestHintLevel(level) {
		if (this.phase != "playing" || this.connection != "connected") {
			return { ok: false, error: "Not connected to the game" };
		}
		if (level == this.hintLevel) {
			return { ok: false, error: "The game is already at that hint level" };
		}
		this.send({ type: "hintLevel", level });
		return { ok: true };
	}

	answerHintLevel(agree) {
		this.send({ type: "hintLevelAnswer", agree: agree === true });
	}

	cancelHintLevel() {
		this.send({ type: "hintLevelCancel" });
	}

	onEvent(listener) {
		this.eventListeners.push(listener);
	}

	info() {
		return {
			phase: this.phase,
			code: this.code,
			color: this.color,
			hintLevel: this.hintLevel,
			rated: this.rated,
			bot: this.bot,
			players: this.players,
			result: this.result && { ...this.result, mine: this.result.winner === null ? "drawn" : this.result.winner == this.color ? "won" : "lost" },
			turnEnds: this.turnEnds,
			opponent: this.opponent,
			connection: this.connection,
			pending: this.pending !== null,
			endedReason: this.endedReason,
			serverStarting: this.serverStarting,
			rewind: this.rewind && {
				keep: this.rewind.keep,
				mine: this.rewind.by == this.color,
				undo: this.moves.length - this.rewind.keep,
			},
			hintRequest: this.hintRequest && { level: this.hintRequest.level, mine: this.hintRequest.by == this.color },
		};
	}

	////////////////////////////////
	// The connection
	////////////////////////////////

	connect() {
		this.clearTimers();
		let ws;
		try {
			ws = new this.WebSocketClass(this.url);
		} catch (err) {
			this.connectionLost();
			return;
		}
		this.ws = ws;
		ws.onopen = () => {
			if (this.ws !== ws) { return; }
			this.heard();
			this.send(/** @type {import("../shared/protocol.js").ClientMessage} */ (this.request)); // (start set it)
			this.timers.ping = setInterval(() => this.send({ type: "ping" }), PING_MS);
		};
		ws.onmessage = event => {
			if (this.ws !== ws) { return; }
			this.heard();
			let message;
			try {
				message = JSON.parse(event.data);
			} catch {
				return;
			}
			this.receive(message);
		};
		ws.onclose = () => {
			if (this.ws !== ws) { return; }
			this.connectionLost();
		};
		ws.onerror = () => {}; // followed by onclose
	}

	// Any message shows the connection is alive; silence for too long means it isn't
	heard() {
		clearTimeout(this.timers.silence);
		this.timers.silence = setTimeout(() => {
			if (this.ws) {
				const ws = this.ws;
				this.ws = null;
				try { ws.close(); } catch { /* already gone */ }
				this.connectionLost();
			}
		}, SILENCE_MS);
	}

	connectionLost() {
		this.ws = null;
		this.clearTimers();
		if (this.phase == "ended" || this.phase == "left") { return; }
		this.connection = "reconnecting";
		this.emit({ type: "status" });
		const delay = RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)];
		this.retries++;
		this.timers.retry = setTimeout(() => this.connect(), delay);
	}

	/** @param {import("../shared/protocol.js").ClientMessage} message */
	send(message) {
		if (this.ws && this.ws.readyState == 1) { // OPEN
			this.ws.send(JSON.stringify(message));
		}
	}

	sendPending() {
		if (this.pending) {
			this.send({ type: "move", seq: this.pending.seq, move: this.pending.move });
		}
	}

	clearTimers() {
		clearInterval(this.timers.ping);
		clearTimeout(this.timers.silence);
		clearTimeout(this.timers.retry);
		this.timers = {};
	}

	// The session is over: no more reconnecting
	finish(phase) {
		this.phase = phase;
		this.pending = null;
		this.forgetSeat();
		this.clearTimers();
		this.clearStartTimers();
		globalThis.removeEventListener?.("online", this.onOnline);
		const ws = this.ws;
		this.ws = null;
		if (ws) {
			try { ws.close(); } catch { /* already gone */ }
		}
		this.emit({ type: "status" });
	}

	////////////////////////////////
	// Messages from the server
	////////////////////////////////

	receive(message) {
		switch (message.type) {
			case "welcome": return this.welcome(message);
			case "move": return this.moveMessage(message);
			case "rejected": return this.rejected(message);
			case "sync": return this.sync(message.moves);
			case "rewind": return this.rewindAsked(message);
			case "rewindEnded": return this.rewindEnded(message);
			case "hintLevelAsked": return this.hintLevelAsked(message);
			case "hintLevelEnded": return this.hintLevelEnded(message);
			case "players":
				this.players = message.players;
				this.timeTurn(message.turnLeft);
				return this.emit({ type: "status" });
			case "result":
				this.result = { winner: message.winner, reason: message.reason, ratings: message.ratings };
				this.turnEnds = null;
				this.emit({ type: "status" });
				return this.emit({ type: "result" });
			case "opponent":
				this.opponent = message.status;
				return this.emit({ type: "status" });
			case "ended":
				this.endedReason = message.reason;
				this.emit({ type: "error", message: this.endedText(message.reason), fatal: true });
				return this.finish("ended");
			case "error": return this.serverError(message);
		}
	}

	// Why the game has been closed, for the player
	endedText(reason) {
		if (reason == ENDED.NOT_COUNTED) { return "The game was stopped, so it doesn't count."; }
		if (reason == ENDED.OPPONENT_LEFT) { return "Your opponent left the game."; }
		const mine = this.result?.winner == this.color;
		const how = {
			[RESULT.LEFT]: mine ? "your opponent left" : "you left",
			[RESULT.AWAY]: (mine ? "your opponent was" : "you were") + " disconnected for too long",
			[RESULT.TIME]: (mine ? "your opponent" : "you") + " ran out of time",
		}[this.result?.reason ?? ""];
		return how ? (mine ? "You won: " : "You lost: ") + how + "." : "The game was closed.";
	}

	/** @param {number | null | undefined} left  how long the side to move has left, in ms; null: no limit */
	timeTurn(left) {
		this.turnEnds = typeof left == "number" ? Date.now() + left : null;
	}

	welcome(message) {
		this.id = message.id;
		this.code = message.code;
		this.token = message.token;
		this.color = message.color;
		this.hintLevel = message.hintLevel ?? "captures";
		this.rated = message.rated === true;
		this.bot = message.bot ?? null;
		this.players = message.players ?? { w: null, b: null };
		this.timeTurn(message.turnLeft);
		this.opponent = message.opponent;
		this.phase = "playing";
		this.connection = "connected";
		this.retries = 0;
		this.clearStartTimers();
		// From now on, a reconnect resumes this seat
		this.request = { type: "resume", code: this.code, token: this.token };
		this.saveSeat();
		this.rewind = null; // the server says again if one is still open
		this.hintRequest = null; // likewise
		this.sync(message.moves);
		// A move sent before the connection dropped: if the server didn't get it, send it again (if it did, the
		// server just confirms it)
		this.sendPending();
	}

	moveMessage({ seq, move, hash, turnLeft }) {
		if (seq == this.moves.length) { this.timeTurn(turnLeft); }
		if (seq < this.moves.length) {
			// Already have it (e.g. the confirmation of a move that arrived in a sync)
			if (this.pending && this.pending.seq == seq) { this.pending = null; this.notify(); }
			return;
		}
		if (seq > this.moves.length) {
			// Missed one: get the whole game again
			return this.send({ type: "sync" });
		}
		const next = cloneState(this.state);
		if (!applyMove(next, move).ok || (hash && positionHash(next) != hash)) {
			// This copy has drifted from the server's: start again from the server's moves
			return this.send({ type: "sync" });
		}
		this.state = next;
		this.moves.push(move);
		if (this.pending && this.pending.seq == seq) {
			this.pending = null;
		}
		this.notify();
	}

	rejected({ seq, error }) {
		if (this.pending && this.pending.seq == seq) {
			this.pending = null;
		}
		this.emit({ type: "error", message: "Move not accepted: " + error, fatal: false });
		this.notify(); // back to the game as it was
	}

	sync(moves) {
		this.useMoves(moves);
		if (this.pending && this.pending.seq != this.moves.length) {
			// It was played (or the game was rewound to before it)
			this.pending = null;
		}
		this.notify();
	}

	rewindAsked({ keep, by }) {
		this.rewind = { keep, by };
		this.emit({ type: "status" });
		this.emit({ type: "rewindAsked", keep, mine: by == this.color });
	}

	rewindEnded({ by, result }) {
		this.rewind = null;
		const mine = by == this.color;
		this.emit({ type: "status" });
		this.emit({ type: "rewindEnded", result, mine });
		const message = {
			[REWIND.AGREED]: "The game was rewound.",
			[REWIND.DECLINED]: mine ? "Your opponent didn't agree to rewind." : null,
			[REWIND.CANCELLED]: mine ? null : "Your opponent withdrew the rewind request.",
			[REWIND.MOVED]: "The rewind request lapsed: a move was played.",
		}[result];
		if (message) {
			this.emit({ type: "error", message, fatal: false });
		}
	}

	hintLevelAsked({ level, by }) {
		this.hintRequest = { level, by };
		this.emit({ type: "status" });
	}

	hintLevelEnded({ level, by, result }) {
		this.hintRequest = null;
		const mine = by == this.color;
		if (result == HINT_CHANGE.AGREED) { this.hintLevel = level; }
		this.emit({ type: "status" });
		this.emit({ type: "hintLevelEnded", result, mine, level });
		const name = level[0].toUpperCase() + level.slice(1);
		const message = {
			[HINT_CHANGE.AGREED]: this.opponent == "waiting" ? null : "The hint level is now " + name + ".",
			[HINT_CHANGE.DECLINED]: mine ? "Your opponent didn't agree to change the hint level." : null,
			[HINT_CHANGE.CANCELLED]: mine ? null : "Your opponent withdrew the hint level request.",
		}[result];
		if (message) {
			this.emit({ type: "error", message, fatal: false });
		}
	}

	serverError({ code, message }) {
		if (code == ERRORS.BAD_REQUEST) {
			this.emit({ type: "error", message, fatal: false });
			return;
		}
		// The game can't be joined or resumed, or this seat was taken over by another tab
		this.endedReason = code;
		this.emit({ type: "error", message, fatal: true });
		this.finish("ended");
	}

	////////////////////////////////
	// The copy of the game
	////////////////////////////////

	useMoves(moves) {
		const state = createInitialState();
		const played = [];
		for (const move of moves) {
			if (!applyMove(state, move).ok) { break; }
			played.push(move);
		}
		this.state = state;
		this.moves = played;
	}

	notify() {
		this.emit({ type: "status" });
		for (const listener of this.listeners) {
			listener(this.getState());
		}
	}

	emit(event) {
		for (const listener of this.eventListeners) {
			listener(event);
		}
	}

	saveSeat() {
		try {
			this.storage.setItem(STORAGE_KEY, JSON.stringify({ code: this.code, token: this.token }));
		} catch {
			// storage blocked: reloading the page won't go back into the game, but nothing else is affected
		}
	}

	forgetSeat() {
		try {
			this.storage.removeItem(STORAGE_KEY);
		} catch {
			// storage blocked
		}
	}
}

// A move as plain data (the page's turn record may carry extra fields)
function plainMove(move) {
	return {
		notAKing: move.notAKing ?? null,
		from: move.from ?? null,
		to: move.to ?? null,
		enPassant: move.enPassant === true,
		promotion: move.promotion === true,
		castle: move.castle === true,
		pcKing: move.pcKing ?? null,
		pcAttackers: (move.pcAttackers ?? []).map(a => [a[0], a[1]]),
		resign: move.resign === true,
	};
}

export { SocketSession, savedSeat };
