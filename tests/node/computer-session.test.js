// The computer opponent's session (src/client/computer-session.js) and its messages (src/engine/ai/player.js), in
// Node: there is no Web Worker here, so the computer thinks in this thread behind the same messages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputerSession, inPagePlayer } from "../../src/client/computer-session.js";
import { ComputerPlayer, PONDER_TURNS, RATING, SLICE_WORK } from "../../src/engine/ai/player.js";
import { createInitialState } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { getHistoryLines, parseMoveText } from "../../src/engine/notation.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
import { Searcher, SearchJob } from "../../src/engine/ai/search.js";
import { move } from "./helpers.js";

// Resolves once the session's state satisfies `done` (checked now, and on every change), or fails after a while
function waitFor(session, done, what) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("timed out waiting for " + what)), 20000);
		const check = () => {
			const state = session.getState();
			if (done(state)) {
				clearTimeout(timer);
				resolve(state);
			}
		};
		session.onChange(check);
		check();
	});
}

const plies = state => getHistoryLines(state.history).length;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Wait until check() is true. The tests wait for things to happen rather than for set times, so that they pass the
// same however busy the machine is (the limit is only so that a broken one ends).
async function eventually(what, check) {
	for (let i = 0; i < 2400 && !check(); i++) { await sleep(25); }
	assert.ok(check(), "timed out waiting for " + what);
}


test("the computer as Black passes on move 0 by itself, then answers White's moves", async () => {
	const s = new ComputerSession({ color: "b", level: "easy" });
	assert.equal(s.thinking, true);
	const passed = await waitFor(s, st => plies(st) == 1, "move 0");
	assert.equal(passed.history.trim(), "0b.");
	assert.equal(s.thinking, false);
	assert.deepEqual(s.submitMove(move("e2", "e4")), { ok: true });
	assert.equal(s.thinking, true);
	const answered = await waitFor(s, st => plies(st) == 3, "Black's reply");
	assert.equal(answered.turnColor, "w");
	s.leave();
});

test("the computer as White waits for Black's move 0, and its turn can't be played by the player", async () => {
	const s = new ComputerSession({ color: "w", level: "easy" });
	assert.equal(s.thinking, false);
	assert.deepEqual(s.submitMove(move(null, null)), { ok: true }); // Black passes on move 0
	assert.deepEqual(s.submitMove(move("e7", "e5")), { ok: false, error: "it's the computer's turn" });
	assert.deepEqual(s.submitMove({ ...blankMove(), resign: true }), { ok: false, error: "it's the computer's turn" });
	await waitFor(s, st => plies(st) == 2 && st.turnColor == "b", "White's first move");
	s.leave();
});

// An in-page computer player (as computer-session.js inPagePlayer) that a test can watch: idle() is true once no
// message is on its way in or out, no slice is due and no question is open, so nothing more can happen
function watchedPlayer() {
	let inFlight = 0;
	const later = fn => { inFlight++; setTimeout(() => { inFlight--; fn(); }, 0); };
	const port = {
		/** @type {any} */
		onmessage: null,
		postMessage: request => later(() => player.receive(structuredClone(request))),
		terminate: () => player.receive({ type: "stop" }),
	};
	const player = new ComputerPlayer(reply => later(() => port.onmessage?.({ data: reply })), later);
	return { port, idle: () => inFlight == 0 && !player.scheduled && player.current === null };
}

test("a new game while the computer thinks: its old answer is never played", async () => {
	const watched = watchedPlayer();
	const s = new ComputerSession({ color: "w", level: "medium", startPlayer: () => watched.port });
	s.submitMove(move(null, null));
	assert.equal(s.thinking, true);
	s.reset();
	assert.equal(s.thinking, false);
	assert.equal(s.getState().history, "");
	await eventually("the computer to settle", watched.idle);
	assert.equal(s.getState().history, "", "the old answer was played");
	s.leave();
});

test("a game against random moves: every turn legal, events in order", async () => {
	const s = new ComputerSession({ color: "b", level: "easy" });
	const events = [];
	s.onEvent(e => events.push(e.type));
	let seed = 11;
	const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
	for (let ply = 0; ply < 24; ply++) {
		const state = await waitFor(s, st => st.result !== null || (st.turnColor == "w" && !s.thinking), "the player's turn");
		if (state.result !== null) { break; }
		const turns = legalTurns(state, { potentialChecks: false });
		assert.deepEqual(s.submitMove(turns[Math.floor(rng() * turns.length)].move), { ok: true });
	}
	assert.ok(!events.includes("error"), events.join(" "));
	assert.ok(events.length >= 4);
	// (Its first "thinking" came from the constructor, before the listener)
	assert.deepEqual(events.slice(0, 3), ["moved", "thinking", "moved"]);
	s.leave();
});

// A ComputerPlayer whose replies are collected, running its slices on setTimeout
function player() {
	/** @type {any[]} */
	const replies = [];
	const p = new ComputerPlayer(reply => replies.push(reply), fn => setTimeout(fn, 0));
	return { p, replies };
}

test("ComputerPlayer: answers with its id, catches up on a game, starts again on a different one", async () => {
	const { p, replies } = player();
	p.receive({ type: "choose", id: 1, history: "0b. ", level: "easy" });
	await eventually("the answer", () => replies.length > 0);
	assert.equal(replies.length, 1);
	assert.equal(replies[0].type, "chosen");
	assert.equal(replies[0].id, 1);
	assert.ok(replies[0].move?.from, "White moves a piece");
	// A different game (not carrying on from the last): played from the start
	p.receive({ type: "choose", id: 2, history: "0b. \r\n1w. (KQBNRP)e2e4(QRP)", level: "easy" });
	await eventually("the second answer", () => replies.length > 1);
	assert.equal(replies[1].id, 2);
	assert.equal(p.state.turnColor, "b");
	assert.equal(p.lines.length, 2);
});

test("ComputerPlayer: a turn is rated for the player with Expert's scoring, not as its level sees it", async () => {
	for (const level of ["random", "easy", "medium"]) {
		const { p, replies } = player();
		const reply = await chosen(p, replies, 1, afterE7e5, level);
		const after = createInitialState();
		for (const line of getHistoryLines(afterE7e5)) {
			const { turn, ...m } = parseMoveText(line);
			applyMove(after, m);
		}
		assert.deepEqual(applyMove(after, reply.move), { ok: true });
		// (In the same slices as the player: all at once may find a different rating. A mate is a ply further off.)
		const job = new SearchJob(new Searcher(), after, RATING, () => 0.5);
		let rated;
		while ((rated = job.step(SLICE_WORK)) === undefined) { /* until done */ }
		assert.ok(Math.abs(reply.rating + (rated?.rating ?? 0)) <= 1, level + ": " + reply.rating + " v " + -(rated?.rating ?? 0));
	}
});

test("ComputerPlayer: stop, or a newer question, means no answer to the old one", async () => {
	const { p, replies } = player();
	p.receive({ type: "choose", id: 1, history: "0b. ", level: "medium" });
	p.receive({ type: "stop" });
	assert.equal(p.current, null, "stopped: nothing left to answer");
	p.receive({ type: "choose", id: 2, history: "0b. ", level: "medium" });
	p.receive({ type: "choose", id: 3, history: "0b. ", level: "easy" });
	await eventually("the answer to 3", () => replies.length > 0);
	assert.equal(p.current, null, "nothing left to answer");
	assert.deepEqual(replies.map(r => r.id), [3]);
});

test("ComputerPlayer: a history that can't be played is an error", () => {
	const { p, replies } = player();
	p.receive({ type: "choose", id: 7, history: "0b. \r\n1w. (KQBNRP)a1a5(QR)", level: "easy" });
	assert.equal(replies.length, 1);
	assert.equal(replies[0].type, "error");
	assert.equal(replies[0].id, 7);
	assert.equal(p.lines.length, 0, "starts again next time");
});

////////////////////////////////
// Pondering
////////////////////////////////


// The history after Black's move 0 and these plies (each [from, to])
function historyAfter(...plies) {
	const state = createInitialState();
	applyMove(state, move(null, null));
	for (const [from, to] of plies) { assert.deepEqual(applyMove(state, move(from, to)), { ok: true }, from + to); }
	return state.history;
}

// The computer is White; it is Black's turn after 1w. e2e4
const blackToMove = historyAfter(["e2", "e4"]);
const afterE7e5 = historyAfter(["e2", "e4"], ["e7", "e5"]);

// The reply to a "choose" sent now
async function chosen(p, replies, id, history, level) {
	const before = replies.length;
	p.receive({ type: "choose", id, history, level });
	await eventually("an answer to " + id, () => replies.length > before);
	assert.equal(replies.length, before + 1, "one answer to " + id);
	return replies[before];
}

// The pondered search of the answer to the staged turn, once it has finished
async function stagedFinished(p) {
	const pondering = /** @type {NonNullable<typeof p.pondering>} */ (p.pondering);
	await eventually("the staged turn's answer to be pondered", () => pondering.staged !== null
		&& /** @type {any} */ (pondering.jobs.get(pondering.staged)).choice !== undefined);
}

test("pondering: the answer to the staged turn is carried on from, and scores as a fresh search", async () => {
	const { p, replies } = player();
	p.receive({ type: "ponder", history: blackToMove, level: "medium" });
	p.receive({ type: "staged", move: move("e7", "e5") });
	await stagedFinished(p);
	assert.equal(replies.length, 0, "pondering answers nothing");
	const reply = await chosen(p, replies, 1, afterE7e5, "medium");
	assert.equal(reply.pondered, true);
	const fresh = player();
	const freshReply = await chosen(fresh.p, fresh.replies, 1, afterE7e5, "medium");
	assert.equal(freshReply.pondered, false);
	assert.equal(reply.score, freshReply.score, "the same best score");
	assert.equal(p.pondering, null, "pondering is over");
});

test("pondering: the opponent's likeliest turns are pondered unstaged, and answered at once when played", async () => {
	const { p, replies } = player();
	p.receive({ type: "ponder", history: blackToMove, level: "easy" });
	const pondering = /** @type {NonNullable<typeof p.pondering>} */ (p.pondering);
	assert.equal(pondering.order.length, PONDER_TURNS);
	await eventually("every answer to be pondered", () => [...pondering.jobs.values()].every(job => job.choice !== undefined));
	// One of those turns is played
	const job = /** @type {any} */ (pondering.jobs.get(pondering.order[2]));
	const reply = await chosen(p, replies, 5, job.state.history, "easy");
	assert.equal(reply.pondered, true);
	assert.equal(reply.id, 5);
});

test("pondering: a level is held to its work limit, however long the opponent takes", async () => {
	// The limit is too small for depth 2
	const level = { depth: 2, work: 900, randomness: 0, quiescence: 4 };
	const fresh = player();
	const freshReply = await chosen(fresh.p, fresh.replies, 1, afterE7e5, level);
	assert.ok(freshReply.depth < 2, "depth " + freshReply.depth + " on its limit");
	const { p, replies } = player();
	p.receive({ type: "ponder", history: blackToMove, level });
	p.receive({ type: "staged", move: move("e7", "e5") });
	await stagedFinished(p);
	await eventually("pondering to end by itself", () => !p.scheduled);
	const reply = await chosen(p, replies, 1, afterE7e5, level);
	assert.equal(reply.pondered, true);
	assert.equal(reply.depth, freshReply.depth);
	assert.equal(reply.score, freshReply.score);
});

test("pondering pauses while the page is hidden, and stop ends it", async () => {
	const { p } = player();
	p.receive({ type: "visible", visible: false });
	p.receive({ type: "ponder", history: blackToMove, level: "medium" });
	await eventually("the hidden player to go idle", () => !p.scheduled);
	const jobs = () => [.../** @type {NonNullable<typeof p.pondering>} */ (p.pondering).jobs.values()];
	assert.ok(jobs().every(job => job.nodes == 0), "searched while hidden");
	p.receive({ type: "visible", visible: true });
	await eventually("pondering to carry on when shown again", () => jobs().some(job => job.nodes > 0));
	p.receive({ type: "stop" });
	assert.equal(p.pondering, null);
});

test("the session ponders on the player's turn and passes on the staged turn", async () => {
	/** @type {string[]} */
	const sent = [];
	const startPlayer = () => {
		const port = inPagePlayer();
		const post = port.postMessage;
		port.postMessage = request => { sent.push(request.type); post(request); };
		return port;
	};
	const s = new ComputerSession({ color: "w", level: "easy", startPlayer });
	assert.deepEqual(sent, [], "nothing to ponder on move 0");
	s.submitMove(move(null, null));
	await waitFor(s, st => plies(st) == 2, "White's first move");
	assert.deepEqual(sent, ["choose", "ponder"]);
	s.stage(move("e7", "e5"));
	assert.equal(sent.at(-1), "staged");
	s.leave();
});

test("load: the game carries on from the plies given, the computer moving if it's its turn", async () => {
	const s = new ComputerSession({ color: "b", level: "easy", startPlayer: inPagePlayer });
	const moves = [];
	s.onEvent(e => { if (e.type == "moved") { moves.push(e.move); } });
	const lines = getHistoryLines(historyAfter(["e2", "e4"]));
	assert.deepEqual(s.load(lines), { ok: true });
	await waitFor(s, st => plies(st) == 3, "Black's answer");
	assert.equal(moves.length, 1);
	assert.deepEqual(getHistoryLines(s.getState().history).slice(0, 2), lines);
	// A ply that can't be played: the game stops before it
	const result = s.load(["0b.", "1w. (KQBNRP)e4e5(QRP)"]); // (e4 is empty)
	assert.equal(result.ok, false);
	assert.equal(plies(s.getState()), 1);
	s.leave();
});
