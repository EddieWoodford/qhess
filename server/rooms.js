// The multiplayer referee: games ("rooms"), their two seats, and checking every move with the same engine
// the browser uses. It knows nothing about websockets: server.js turns each websocket into a "connection"
//   conn = { send(message), close(), user() }     user(): who is signed in there (users.js), or null; may be left out
// and passes its messages to handle(conn, message) and its end to disconnect(conn). The tests drive it the
// same way. The messages are described in src/shared/protocol.js.

import { randomUUID } from "node:crypto";
import { createInitialState, cloneState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { isSquare } from "../src/engine/utils.js";
import { positionHash } from "../src/engine/position-hash.js";
import { OPPONENT, ENDED, RESULT, RATED_PLIES, REWIND, ERRORS, HINT_LEVELS, HINT_CHANGE, normalizeCode } from "../src/shared/protocol.js";
import { randomCode } from "./codes.js";
import { MemoryGameStore } from "./store.js";
import { gameEnd } from "./archive.js";
import { getHistoryLines } from "../src/engine/notation.js";
import { LEVEL_INFO } from "../src/client/level-info.js";
import { DELETED } from "./users.js";

// Rated games (protocol.js): how long a player may be disconnected, and take over a turn
const AWAY_MS = 5 * 60 * 1000;
const TURN_MS = 15 * 60 * 1000;

const COLORS = ["w", "b"];
const other = color => color == "w" ? "b" : "w";

// The colour that plays move number seq: Black's move 0 first, then White, Black, ...
const colorOfMove = seq => seq % 2 == 0 ? "b" : "w";

// A move from the network, checked to be the right shape and copied into a clean object; or null if it isn't
// a move at all. (Whether it's a legal move is up to the engine.)
function cleanMove(move) {
	if (move === null || typeof move != "object" || Array.isArray(move)) { return null; }
	const coordOrNull = v => {
		if (v === undefined || v === null) { return null; }
		return isSquare(v) ? [v[0], v[1]] : undefined;
	};
	const clean = {
		notAKing: coordOrNull(move.notAKing),
		from: coordOrNull(move.from),
		to: coordOrNull(move.to),
		enPassant: move.enPassant === true,
		promotion: move.promotion === true,
		castle: move.castle === true,
		pcKing: coordOrNull(move.pcKing),
		pcAttackers: /** @type {number[][]} */ ([]),
		resign: move.resign === true,
	};
	if (Object.values(clean).includes(undefined)) { return null; }
	const attackers = move.pcAttackers ?? [];
	if (!Array.isArray(attackers) || attackers.length > 16 || !attackers.every(isSquare)) { return null; }
	clean.pcAttackers = attackers.map((/** @type {number[]} */ a) => [a[0], a[1]]);
	return clean;
}

class GameServer {
	// options:
	//   store        where games are kept (default: in memory). See store.js.
	//   archive      where every game played is kept for good (archive.js), or null to keep none (the default)
	//   emptyRoomMs  close a game once nobody has been connected to it for this long (default 1 hour)
	//   users, ratings, bots   for rated games (users.js, ratings.js, bots.js); without them there are none
	//   engine       the engine's version, kept with the computer's games (bots.js engineVersion)
	//   awayMs, turnMs   rated games' limits
	//   random       () => [0, 1), for join codes and random colours (tests pass their own)
	//   log          (text) => void
	constructor(options = {}) {
		this.store = options.store ?? new MemoryGameStore();
		/** @type {import("./archive.js").GameArchive | null} */
		this.archive = options.archive ?? null;
		this.emptyRoomMs = options.emptyRoomMs ?? 60 * 60 * 1000;
		/** @type {import("./users.js").UserStore | null} */
		this.users = options.users ?? null;
		/** @type {import("./ratings.js").Ratings | null} */
		this.ratings = options.ratings ?? null;
		/** @type {{ choose(question: import("./bots.js").Question): Promise<import("../src/shared/protocol.js").Move> } | null} */
		this.bots = options.bots ?? null;
		this.engine = options.engine ?? null;
		this.awayMs = options.awayMs ?? AWAY_MS;
		this.turnMs = options.turnMs ?? TURN_MS;
		this.random = options.random ?? Math.random;
		this.log = options.log ?? (() => {});
		// The games being played, by code: { record (see store.js), state (engine state), conns: { w, b },
		// emptyTimer, rewind, hintRequest }. The record is saved to the store after every change. rewind: the open
		// rewind request, { keep, by }, or null; hintRequest: the open hint level request, { level, by }, or null
		// (neither is saved: a server restart forgets them). In a rated game, turnEnds: when the turn runs out, or null; turnTimer;
		// away: { w, b }, since when each player has been disconnected, or null; awayTimers: { w, b }.
		this.rooms = new Map();
		// Which game and seat each connection is in: conn -> { room, color }
		this.seats = new Map();
		// Messages are handled one at a time, in order, so a game never changes under a half-finished request
		this.queue = Promise.resolve();
		this.closed = false;
	}

	// A message from conn: an object, or the raw JSON text. Returns a promise that settles once it's handled.
	handle(conn, message) {
		return this.enqueue(() => this.process(conn, message));
	}

	// conn has closed (or been lost)
	disconnect(conn) {
		return this.enqueue(() => this.detach(conn));
	}

	// Carry on with the games in the store, after a restart: each waits for its players as if they had just been cut off
	async restore() {
		const started = Date.now();
		for (const record of await this.store.all()) {
			if (this.rooms.has(record.code)) { continue; }
			const room = this.openRoom(record);
			if (!room) { await this.store.delete(record.code); } // (the rules have changed under it)
			if (room && this.inPlay(room)) {
				// (Both went at the same moment, with the server: if neither comes back, neither loses.)
				for (const color of COLORS) { this.startAway(room, color, started); }
				this.startTurn(room);
				const { bot } = record;
				if (bot && !String(bot.engine).endsWith(this.engine)) { bot.engine += "+" + this.engine; } // (it goes on with another)
				this.botTurn(room);
			}
		}
		if (this.rooms.size > 0) { this.log("Games carried on: " + this.rooms.size); }
	}

	// Stop: every timer, and listening to the players. The games stay in the store.
	close() {
		this.closed = true;
		for (const room of this.rooms.values()) {
			this.stopTimers(room);
		}
	}

	enqueue(task) {
		if (this.closed) { return Promise.resolve(); }
		const run = this.queue.then(task).catch(err => this.log("Error: " + (err?.stack ?? err)));
		this.queue = run;
		return run;
	}

	async process(conn, message) {
		if (typeof message == "string") {
			try {
				message = JSON.parse(message);
			} catch {
				return this.error(conn, ERRORS.BAD_REQUEST, "not JSON");
			}
		}
		if (message === null || typeof message != "object") {
			return this.error(conn, ERRORS.BAD_REQUEST, "not a message");
		}
		switch (message.type) {
			case "create": return this.create(conn, message);
			case "join": return this.join(conn, message);
			case "resume": return this.resume(conn, message);
			case "move": return this.move(conn, message);
			case "sync": return this.sync(conn);
			case "rewind": return this.askRewind(conn, message);
			case "rewindAnswer": return this.answerRewind(conn, message);
			case "rewindCancel": return this.cancelRewind(conn);
			case "hintLevel": return this.askHintLevel(conn, message);
			case "hintLevelAnswer": return this.answerHintLevel(conn, message);
			case "hintLevelCancel": return this.cancelHintLevel(conn);
			case "leave": return this.leave(conn);
			case "ping": return send(conn, { type: "pong" });
			default: return this.error(conn, ERRORS.BAD_REQUEST, "unknown message type");
		}
	}

	////////////////////////////////
	// Requests
	////////////////////////////////

	async create(conn, { color, hintLevel = "captures", rated = false, level = null }) {
		if (!HINT_LEVELS.includes(hintLevel)) {
			return this.error(conn, ERRORS.BAD_REQUEST, "hintLevel must be one of " + HINT_LEVELS.join(", "));
		}
		if (color == "random") {
			color = this.random() < 0.5 ? "w" : "b";
		}
		if (!COLORS.includes(color)) {
			return this.error(conn, ERRORS.BAD_REQUEST, "color must be w, b or random");
		}
		const user = conn.user?.() ?? null;
		if (rated !== true && rated !== false || level !== null && (!rated || !Object.hasOwn(LEVEL_INFO, level) || !this.bots)) {
			return this.error(conn, ERRORS.BAD_REQUEST, "not a game that can be played");
		}
		if (rated && (!user || !this.ratings)) {
			return this.error(conn, ERRORS.NOT_RATED, "Sign in (the Account tab) to play rated games.");
		}
		await this.leave(conn); // a connection is in one game at a time
		if (level !== null && [...this.rooms.values()].some(r => r.record.bot && this.inPlay(r) && COLORS.some(c => r.record.seats[c].user == user.id))) {
			// (the server works out the computer's turns: one game each)
			return this.error(conn, ERRORS.NOT_RATED, "You're already playing a rated game against the computer, in another tab or on another device.");
		}
		let code;
		do {
			code = randomCode(this.random);
		} while (this.rooms.has(code) || await this.store.has(code));
		const now = Date.now();
		const record = { id: randomUUID(), code, createdAt: now, updatedAt: now, seats: { w: null, b: null }, joinedColor: null, hintLevel,
			rated, bot: level === null ? null : { color: other(color), level, seed: randomUUID(), engine: this.engine }, result: null, moves: [] };
		record.seats[color] = { token: randomUUID(), user: user?.id ?? null };
		if (record.bot) { record.seats[record.bot.color] = { token: randomUUID(), user: null }; }
		const room = this.addRoom(record, createInitialState());
		await this.store.save(record);
		this.log("Game " + code + " created (creator plays " + color + (rated ? ", rated" : "") + (level ? ", against " + level : "") + ")");
		if (record.bot) { this.startTurn(room); }
		this.attach(conn, room, color);
		this.botTurn(room);
	}

	async join(conn, { code }) {
		const room = await this.findRoom(code);
		if (!room) {
			return this.error(conn, ERRORS.NOT_FOUND, "There's no game with that code");
		}
		if (this.seats.get(conn)?.room === room) {
			return this.error(conn, ERRORS.BAD_REQUEST, "You're already in that game");
		}
		const free = COLORS.find(c => room.record.seats[c] === null);
		const retaking = !free;
		const color = free ?? this.retakableSeat(room);
		if (!color) {
			return this.error(conn, ERRORS.FULL, "That game already has two players");
		}
		const user = conn.user?.() ?? null;
		if (room.record.rated) {
			if (!user) { return this.error(conn, ERRORS.NOT_RATED, "This is a rated game: sign in (the Account tab), then join it."); }
			if (room.record.seats[other(color)].user == user.id) {
				return this.error(conn, ERRORS.NOT_RATED, "This is your own rated game: someone else has to join it.");
			}
			if (retaking && room.record.seats[color].user != user.id) {
				return this.error(conn, ERRORS.FULL, "That game already has two players");
			}
		}
		await this.leave(conn);
		if (retaking) {
			this.replaceConn(room, color);
		}
		// A new token: whoever had the seat before can't resume it
		room.record.seats[color] = { token: randomUUID(), user: user?.id ?? null };
		room.record.joinedColor = color;
		if (!retaking) { this.startTurn(room); }
		await this.save(room);
		this.log("Game " + room.record.code + ": " + color + (retaking ? " joined again, taking the seat over" : " joined"));
		this.attach(conn, room, color);
	}

	// The seat a join may take over in a full game, or null. Joining from a link often happens twice: a phone
	// opens the link in the messaging app's own browser first, then in its real browser. So until the joiner
	// has made a move, joining again takes their seat over. The creator's seat is never taken.
	retakableSeat(room) {
		const color = room.record.joinedColor;
		if (!color) { return null; }
		const hasMoved = room.record.moves.some((_, seq) => colorOfMove(seq) == color);
		return hasMoved ? null : color;
	}

	// The connection in room's color seat (if any) is told it has been replaced, and dropped
	replaceConn(room, color) {
		const previous = room.conns[color];
		if (!previous) { return; }
		this.seats.delete(previous);
		room.conns[color] = null;
		this.error(previous, ERRORS.REPLACED, "This game was opened somewhere else");
		previous.close();
	}

	async resume(conn, { code, token }) {
		const room = await this.findRoom(code);
		if (!room) {
			return this.error(conn, ERRORS.NOT_FOUND, "That game no longer exists (it ended, or the server was restarted)");
		}
		const color = COLORS.find(c => room.record.seats[c] !== null && room.record.seats[c].token === token);
		if (!color) {
			return this.error(conn, ERRORS.BAD_TOKEN, "That seat isn't yours");
		}
		if (room.conns[color] !== conn) {
			// The seat is being taken over (a reconnect before the old connection was noticed as lost, or
			// another tab): the old connection is told and dropped
			this.replaceConn(room, color);
		}
		if (this.seats.get(conn)?.room !== room) {
			await this.leave(conn);
		}
		this.attach(conn, room, color);
	}

	async move(conn, { seq, move }) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		const { room, color } = seat;
		const moves = room.record.moves;
		if (!Number.isInteger(seq) || seq < 0) {
			return this.error(conn, ERRORS.BAD_REQUEST, "seq must be a move number");
		}
		if (seq < moves.length) {
			// Already played: a resend after a reconnect. If it's this player's move as it was played, just
			// confirm it again; otherwise their copy of the game is out of date.
			const clean = cleanMove(move);
			if (colorOfMove(seq) == color && clean && JSON.stringify(clean) == JSON.stringify(moves[seq])) {
				return send(conn, this.moveMessage(room, seq));
			}
			return this.sync(conn);
		}
		if (seq > moves.length) {
			return this.sync(conn);
		}
		if (room.state.turnColor != color) {
			return send(conn, { type: "rejected", seq, error: "It's not your turn" });
		}
		if (room.record.seats[other(color)] === null) {
			return send(conn, { type: "rejected", seq, error: "Wait for your opponent to join" });
		}
		const clean = cleanMove(move);
		if (!clean) {
			return send(conn, { type: "rejected", seq, error: "That isn't a move" });
		}
		const error = await this.play(room, clean);
		if (error !== null) { send(conn, { type: "rejected", seq, error }); }
	}

	// Play the next move, telling both players: for the mover it's the confirmation. Returns why it can't be played, or null.
	async play(room, move) {
		// On a copy, so a move that fails part-way leaves the game as it was
		const next = cloneState(room.state);
		const result = applyMove(next, move);
		if (!result.ok) { return result.error ?? "That move can't be played"; }
		room.state = next;
		room.record.moves.push(move);
		this.startTurn(room);
		await this.save(room);
		this.keep(room);
		this.endRewind(room, REWIND.MOVED);
		this.broadcast(room, this.moveMessage(room, room.record.moves.length - 1));
		if (room.record.rated && next.result) {
			await this.settle(room, gameEnd(next).winner, next.result);
		}
		this.botTurn(room);
		return null;
	}

	sync(conn) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		send(conn, { type: "sync", moves: seat.room.record.moves });
	}

	////////////////////////////////
	// Rewinding: one player asks to take the game back to an earlier position, the other agrees or not
	////////////////////////////////

	async askRewind(conn, { keep }) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		const { room, color } = seat;
		if (!Number.isInteger(keep) || keep < 0 || keep >= room.record.moves.length) {
			return this.error(conn, ERRORS.BAD_REQUEST, "keep must be a number of moves before the latest");
		}
		if (room.record.seats[other(color)] === null) {
			return this.error(conn, ERRORS.BAD_REQUEST, "Wait for your opponent to join");
		}
		if (room.record.rated) {
			return this.error(conn, ERRORS.BAD_REQUEST, "A rated game can't be rewound");
		}
		room.rewind = { keep, by: color };
		this.broadcast(room, { type: "rewind", ...room.rewind });
	}

	async answerRewind(conn, { agree }) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		const { room, color } = seat;
		if (!room.rewind || room.rewind.by == color) { return; } // nothing to answer (it may just have ended)
		if (agree !== true) {
			return this.endRewind(room, REWIND.DECLINED);
		}
		const keep = room.rewind.keep;
		const state = createInitialState();
		room.record.moves.slice(0, keep).forEach(m => applyMove(state, m));
		room.state = state;
		room.record.moves.length = keep;
		await this.save(room);
		this.log("Game " + room.record.code + ": rewound to " + keep + " moves");
		this.broadcast(room, { type: "sync", moves: room.record.moves });
		this.endRewind(room, REWIND.AGREED);
	}

	cancelRewind(conn) {
		const seat = this.seats.get(conn);
		if (seat?.room.rewind?.by == seat?.color) {
			this.endRewind(seat.room, REWIND.CANCELLED);
		}
	}

	// Close the room's rewind request, if it has one, telling both players why
	endRewind(room, result) {
		if (!room.rewind) { return; }
		const message = { type: "rewindEnded", ...room.rewind, result };
		room.rewind = null;
		this.broadcast(room, message);
	}

	////////////////////////////////
	// Changing the hint level: one player asks, the other agrees or not (like rewinding, but moves don't end it)
	////////////////////////////////

	async askHintLevel(conn, { level }) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		const { room, color } = seat;
		if (!HINT_LEVELS.includes(level)) {
			return this.error(conn, ERRORS.BAD_REQUEST, "level must be one of " + HINT_LEVELS.join(", "));
		}
		if (level == (room.record.hintLevel ?? "captures")) {
			return this.error(conn, ERRORS.BAD_REQUEST, "The game is already at that hint level");
		}
		if (room.record.rated && room.record.seats[other(color)] !== null) {
			return this.error(conn, ERRORS.BAD_REQUEST, "A rated game's hint level can't be changed");
		}
		room.hintRequest = { level, by: color };
		if (room.record.seats[other(color)] === null) {
			return this.endHintLevel(room, HINT_CHANGE.AGREED); // nobody to ask yet
		}
		this.broadcast(room, { type: "hintLevelAsked", ...room.hintRequest });
	}

	async answerHintLevel(conn, { agree }) {
		const seat = this.seats.get(conn);
		if (!seat) {
			return this.error(conn, ERRORS.NOT_IN_GAME, "You're not in a game");
		}
		const { room, color } = seat;
		if (!room.hintRequest || room.hintRequest.by == color) { return; } // nothing to answer (it may just have ended)
		await this.endHintLevel(room, agree === true ? HINT_CHANGE.AGREED : HINT_CHANGE.DECLINED);
	}

	cancelHintLevel(conn) {
		const seat = this.seats.get(conn);
		if (seat?.room.hintRequest?.by == seat?.color) {
			this.endHintLevel(seat.room, HINT_CHANGE.CANCELLED);
		}
	}

	// Close the room's hint level request, if it has one (applying it if agreed), telling both players
	async endHintLevel(room, result) {
		if (!room.hintRequest) { return; }
		const message = { type: "hintLevelEnded", ...room.hintRequest, result };
		room.hintRequest = null;
		if (result == HINT_CHANGE.AGREED) {
			room.record.hintLevel = message.level;
			await this.save(room);
			this.log("Game " + room.record.code + ": hint level now " + message.level);
		}
		this.broadcast(room, message);
	}

	////////////////////////////////
	// Rated games
	////////////////////////////////

	// Is this a rated game that can still be won and lost? (Not while waiting for someone to join.)
	inPlay(room) {
		return room.record.rated && !room.record.result && !room.state.result && COLORS.every(c => room.record.seats[c] !== null);
	}

	// A turn starts: from now on its player's time runs (the computer has as long as it needs)
	startTurn(room) {
		clearTimeout(room.turnTimer);
		room.turnEnds = null;
		const color = room.state.turnColor;
		if (!this.inPlay(room) || room.record.bot?.color == color) { return; }
		room.turnEnds = Date.now() + this.turnMs;
		room.turnTimer = this.later(this.turnMs, async () => {
			if (this.inPlay(room)) { await this.forfeit(room, color, RESULT.TIME); }
		});
	}

	// A player of a rated game is disconnected: they lose if they stay away
	startAway(room, color, since = Date.now()) {
		if (!this.inPlay(room) || room.record.bot?.color == color) { return; }
		room.away[color] = since;
		clearTimeout(room.awayTimers[color]);
		room.awayTimers[color] = this.later(this.awayMs, async () => {
			if (!this.inPlay(room) || room.conns[color]) { return; }
			await (room.away[other(color)] === since ? this.callOff(room) : this.forfeit(room, color, RESULT.AWAY));
		});
	}

	// Do `task` in its turn, `ms` from now, unless the server is stopping
	later(ms, task) {
		const timer = setTimeout(() => this.enqueue(task), ms);
		timer.unref?.(); // don't keep Node running just for this
		return timer;
	}

	stopTimers(room) {
		for (const timer of [room.emptyTimer, room.turnTimer, room.awayTimers.w, room.awayTimers.b]) { clearTimeout(timer); }
	}

	// The computer's turn, if it is: worked out meanwhile, then played like anyone's
	botTurn(room) {
		const { bot, moves } = room.record;
		if (!bot || !this.inPlay(room) || room.state.turnColor != bot.color) { return; }
		const seq = moves.length;
		const stillWaiting = () => this.rooms.get(room.record.code) === room && this.inPlay(room) && moves.length == seq;
		const failed = async why => {
			this.log("Game " + room.record.code + ": the computer couldn't move: " + why);
			if (stillWaiting()) { await this.callOff(room); }
		};
		this.bots?.choose({ moves: moves.slice(), level: bot.level, seed: bot.seed }).then(
			move => this.enqueue(async () => {
				if (!stillWaiting()) { return; }
				const error = await this.play(room, cleanMove(move));
				if (error !== null) { await failed(error); }
			}),
			err => this.enqueue(() => failed(err)));
	}

	// A rated game is over: change the ratings, and tell the players. winner: null for a draw
	async settle(room, winner, reason) {
		const { id, code, seats, bot } = room.record;
		clearTimeout(room.turnTimer);
		room.turnEnds = null;
		const player = color => bot?.color == color ? { level: bot.level } : { user: seats[color].user };
		/** @type {ReturnType<import("./ratings.js").Ratings["settle"]>} */
		let ratings = null;
		try {
			if (room.record.moves.length >= RATED_PLIES) {
				ratings = this.ratings?.settle({ gameId: id, players: { w: player("w"), b: player("b") }, winner, reason,
					plies: getHistoryLines(room.state.history), bot }) ?? null;
			}
		} catch (err) {
			this.log("Game " + code + " couldn't be rated: " + err);
		}
		room.record.result = { winner, reason, ratings };
		await this.save(room);
		this.log("Game " + code + ": " + (winner ? winner + " won" : "a draw") + " (" + reason + ")" + (ratings ? "" : ", not counted"));
		this.broadcast(room, { type: "result", ...room.record.result });
	}

	// `loser` can't, or won't, play on: they lose, if the game counts yet, and it is closed
	async forfeit(room, loser, reason) {
		if (room.record.moves.length < RATED_PLIES) { return this.callOff(room); }
		const winner = other(loser);
		await this.settle(room, winner, reason);
		this.archive?.finish(room.record.id, { result: reason, winner });
		this.broadcast(room, { type: "ended", reason: ENDED.RESULT });
		await this.removeRoom(room);
	}

	// A rated game stops without counting
	async callOff(room) {
		this.broadcast(room, { type: "ended", reason: ENDED.NOT_COUNTED });
		await this.removeRoom(room);
	}

	// A user is deleting their account: they leave their games
	forgetUser(userId) {
		return this.enqueue(async () => {
			for (const room of [...this.rooms.values()]) {
				const { seats } = room.record;
				for (const color of COLORS) {
					if (seats[color]?.user != userId) { continue; }
					if (this.inPlay(room)) {
						await this.forfeit(room, color, RESULT.LEFT);
					} else if (room.record.rated && !room.record.result) {
						await this.callOff(room); // (nobody has joined it yet)
					}
					seats[color].user = DELETED;
					if (!this.rooms.has(room.record.code)) { continue; }
					await this.save(room);
					this.broadcast(room, { type: "players", players: this.players(room), turnLeft: this.turnLeft(room) });
				}
			}
		});
	}

	// Who is playing (protocol.js "players")
	players(room) {
		const { seats, bot } = room.record;
		const info = color => {
			if (bot?.color == color) {
				const { name, elo } = LEVEL_INFO[bot.level];
				return { name: "Computer (" + name + ")", rating: elo };
			}
			const user = this.users?.get(seats[color]?.user);
			return user ? { name: user.name, rating: Math.round(user.rating) } : null;
		};
		return { w: info("w"), b: info("b") };
	}

	turnLeft(room) {
		return room.turnEnds === null ? null : Math.max(0, room.turnEnds - Date.now());
	}

	////////////////////////////////
	// Leaving
	////////////////////////////////

	// Leave the game conn is in, if any: the game is closed, and the other player told. A rated game is lost.
	async leave(conn) {
		const seat = this.seats.get(conn);
		if (!seat) { return; }
		const { room, color } = seat;
		this.log("Game " + room.record.code + ": " + color + " left; game closed");
		if (this.inPlay(room)) {
			this.seats.delete(conn); // (they know)
			room.conns[color] = null;
			return this.forfeit(room, color, RESULT.LEFT);
		}
		const opponent = room.conns[other(color)];
		if (opponent) {
			send(opponent, { type: "ended", reason: ENDED.OPPONENT_LEFT });
		}
		await this.removeRoom(room);
	}

	////////////////////////////////
	// Rooms and seats
	////////////////////////////////

	addRoom(record, state) {
		const room = { record, state, conns: { w: null, b: null }, emptyTimer: null, rewind: null, hintRequest: null,
			turnEnds: null, turnTimer: undefined, away: { w: null, b: null }, awayTimers: { w: undefined, b: undefined } };
		this.rooms.set(record.code, room);
		return room;
	}

	async removeRoom(room) {
		this.stopTimers(room);
		for (const color of COLORS) {
			if (room.conns[color]) {
				this.seats.delete(room.conns[color]);
				room.conns[color] = null;
			}
		}
		this.rooms.delete(room.record.code);
		await this.store.delete(room.record.code);
	}

	// The game with this code (as typed by a person, or exact), from those being played or the store;
	// null if there isn't one.
	async findRoom(code) {
		code = normalizeCode(code);
		if (code === null) { return null; }
		if (this.rooms.has(code)) {
			return this.rooms.get(code);
		}
		const record = await this.store.get(code);
		return record && this.openRoom(record);
	}

	// A room for a game from the store, its position rebuilt from its moves; null if they can't be played
	openRoom(record) {
		const state = createInitialState();
		for (const move of record.moves) {
			if (!applyMove(state, move).ok) {
				this.log("Game " + record.code + " couldn't be rebuilt from its moves");
				return null;
			}
		}
		const room = this.addRoom(record, state);
		this.startEmptyTimer(room);
		return room;
	}

	async save(room) {
		room.record.updatedAt = Date.now();
		await this.store.save(room.record);
	}

	// Keep the game as it is now for good. A move played after a rewind makes a branch there by itself. The game goes
	// on if it can't be kept; the next move tries again, with every move.
	keep(room) {
		if (!this.archive) { return; }
		const { id, code, hintLevel, bot, seats } = room.record;
		const users = { w: seats.w?.user, b: seats.b?.user };
		const kind = bot ? { kind: /** @type {const} */ ("computer"), level: bot.level, color: other(bot.color) } : { kind: /** @type {const} */ ("online"), code };
		try {
			this.archive.record({ id, writer: "online", ...kind, hintLevel, users }, getHistoryLines(room.state.history), gameEnd(room.state));
		} catch (err) {
			this.log("Game " + code + " couldn't be kept: " + err);
		}
	}

	// Seat conn in room as color, and tell both players
	attach(conn, room, color) {
		clearTimeout(room.emptyTimer);
		room.emptyTimer = null;
		room.conns[color] = conn;
		clearTimeout(room.awayTimers[color]);
		room.away[color] = null;
		this.seats.set(conn, { room, color });
		const opp = other(color);
		send(conn, {
			type: "welcome",
			id: room.record.id,
			code: room.record.code,
			token: room.record.seats[color].token,
			color,
			moves: room.record.moves,
			opponent: this.opponentStatus(room, opp),
			hintLevel: room.record.hintLevel ?? "captures",
			rated: room.record.rated === true,
			bot: room.record.bot?.level ?? null,
			players: this.players(room),
			turnLeft: this.turnLeft(room),
		});
		if (room.record.result) {
			send(conn, { type: "result", ...room.record.result });
		}
		if (room.conns[opp]) {
			send(room.conns[opp], { type: "players", players: this.players(room), turnLeft: this.turnLeft(room) });
			send(room.conns[opp], { type: "opponent", status: OPPONENT.CONNECTED });
		}
		if (room.rewind) {
			send(conn, { type: "rewind", ...room.rewind });
		}
		if (room.hintRequest) {
			send(conn, { type: "hintLevelAsked", ...room.hintRequest });
		}
	}

	// conn's connection has gone: its seat is kept, and the other player told
	detach(conn) {
		const seat = this.seats.get(conn);
		if (!seat) { return; }
		this.seats.delete(conn);
		const { room, color } = seat;
		if (room.conns[color] !== conn) { return; }
		room.conns[color] = null;
		this.startAway(room, color);
		const opponent = room.conns[other(color)];
		if (opponent) {
			send(opponent, { type: "opponent", status: OPPONENT.DISCONNECTED });
		} else {
			this.startEmptyTimer(room);
		}
	}

	// Close the game if nobody comes back to it
	startEmptyTimer(room) {
		clearTimeout(room.emptyTimer);
		room.emptyTimer = setTimeout(() => this.enqueue(async () => {
			if (this.rooms.get(room.record.code) === room && !room.conns.w && !room.conns.b) {
				this.log("Game " + room.record.code + " closed: nobody connected");
				await this.removeRoom(room);
			}
		}), this.emptyRoomMs);
		room.emptyTimer.unref?.(); // don't keep Node running just for this
	}

	opponentStatus(room, color) {
		if (room.record.seats[color] === null) { return OPPONENT.WAITING; }
		return room.conns[color] || room.record.bot?.color == color ? OPPONENT.CONNECTED : OPPONENT.DISCONNECTED;
	}

	/** @returns {import("../src/shared/protocol.js").ServerMessage} */
	moveMessage(room, seq) {
		// The position after move seq: the current one when it's the latest move (the usual case)
		let state = room.state;
		if (seq != room.record.moves.length - 1) {
			state = createInitialState();
			room.record.moves.slice(0, seq + 1).forEach(m => applyMove(state, m));
		}
		return { type: "move", seq, move: room.record.moves[seq], color: colorOfMove(seq), hash: positionHash(state), turnLeft: this.turnLeft(room) };
	}

	/** @param {import("../src/shared/protocol.js").ServerMessage} message */
	broadcast(room, message) {
		for (const color of COLORS) {
			if (room.conns[color]) { send(room.conns[color], message); }
		}
	}

	error(conn, code, message) {
		send(conn, { type: "error", code, message });
	}
}

/** @param {import("../src/shared/protocol.js").ServerMessage} message */
function send(conn, message) {
	try {
		conn.send(message);
	} catch {
		// The connection has gone; its close is handled separately
	}
}

export { GameServer, cleanMove, colorOfMove };
