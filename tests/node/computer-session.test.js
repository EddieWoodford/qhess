// The computer opponent's session (src/client/computer-session.js) and its messages (src/engine/ai/player.js), in
// Node: there is no Web Worker here, so the computer thinks in this thread behind the same messages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputerSession, inPagePlayer } from "../../src/client/computer-session.js";
import { ComputerPlayer, PONDER_TURNS } from "../../src/engine/ai/player.js";
import { createInitialState } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { getHistoryLines } from "../../src/engine/notation.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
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

test("a new game while the computer thinks: its old answer is never played", async () => {
	const s = new ComputerSession({ color: "w", level: "medium" });
	s.submitMove(move(null, null));
	assert.equal(s.thinking, true);
	s.reset();
	assert.equal(s.thinking, false);
	assert.equal(s.getState().history, "");
	await new Promise(resolve => setTimeout(resolve, 1500)); // (Medium answers the opening in well under this)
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
	return { p, replies, settle: () => new Promise(resolve => setTimeout(resolve, 300)) };
}

test("ComputerPlayer: answers with its id, catches up on a game, starts again on a different one", async () => {
	const { p, replies, settle } = player();
	p.receive({ type: "choose", id: 1, history: "0b. ", level: "easy" });
	await settle();
	assert.equal(replies.length, 1);
	assert.equal(replies[0].type, "chosen");
	assert.equal(replies[0].id, 1);
	assert.ok(replies[0].move?.from, "White moves a piece");
	// A different game (not carrying on from the last): played from the start
	p.receive({ type: "choose", id: 2, history: "0b. \r\n1w. (KQBNRP)e2e4(QRP)", level: "easy" });
	await settle();
	assert.equal(replies[1].id, 2);
	assert.equal(p.state.turnColor, "b");
	assert.equal(p.lines.length, 2);
});

test("ComputerPlayer: stop, or a newer question, means no answer to the old one", async () => {
	const { p, replies, settle } = player();
	p.receive({ type: "choose", id: 1, history: "0b. ", level: "medium" });
	p.receive({ type: "stop" });
	await settle();
	assert.equal(replies.length, 0);
	p.receive({ type: "choose", id: 2, history: "0b. ", level: "medium" });
	p.receive({ type: "choose", id: 3, history: "0b. ", level: "easy" });
	await new Promise(resolve => setTimeout(resolve, 1500));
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
	for (let i = 0; i < 400 && replies.length == before; i++) { await sleep(25); }
	assert.equal(replies.length, before + 1, "an answer to " + id);
	return replies[before];
}

test("pondering: the answer to the staged turn is carried on from, and scores as a fresh search", async () => {
	const { p, replies } = player();
	p.receive({ type: "ponder", history: blackToMove, level: "medium" });
	p.receive({ type: "staged", move: move("e7", "e5") });
	await sleep(1500);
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
	for (let i = 0; i < 200 && [...pondering.jobs.values()].some(job => job.choice === undefined); i++) { await sleep(25); }
	assert.ok([...pondering.jobs.values()].every(job => job.choice !== undefined), "every answer finished");
	// One of those turns is played
	const job = /** @type {any} */ (pondering.jobs.get(pondering.order[2]));
	const reply = await chosen(p, replies, 5, job.state.history, "easy");
	assert.equal(reply.pondered, true);
	assert.equal(reply.id, 5);
});

test("pondering: a timed level searches deeper after pondering than in its time alone", async () => {
	const level = { depth: 8, timeMs: 300, randomness: 0, quiescence: 4 };
	const fresh = player();
	const freshReply = await chosen(fresh.p, fresh.replies, 1, afterE7e5, level);
	const { p, replies } = player();
	p.receive({ type: "ponder", history: blackToMove, level });
	p.receive({ type: "staged", move: move("e7", "e5") });
	await sleep(2000);
	const reply = await chosen(p, replies, 1, afterE7e5, level);
	assert.equal(reply.pondered, true);
	assert.ok(reply.depth > freshReply.depth, "depth " + reply.depth + " after pondering, " + freshReply.depth + " without");
});

test("pondering pauses while the page is hidden, and stop ends it", async () => {
	const { p } = player();
	p.receive({ type: "visible", visible: false });
	p.receive({ type: "ponder", history: blackToMove, level: "medium" });
	await sleep(400);
	const jobs = () => [.../** @type {NonNullable<typeof p.pondering>} */ (p.pondering).jobs.values()];
	assert.ok(jobs().every(job => job.nodes == 0), "searched while hidden");
	p.receive({ type: "visible", visible: true });
	await sleep(400);
	assert.ok(jobs().some(job => job.nodes > 0), "didn't carry on when shown again");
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
