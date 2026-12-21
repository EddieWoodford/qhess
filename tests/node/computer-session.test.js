// The computer opponent's session (src/client/computer-session.js) and its messages (src/engine/ai/player.js), in
// Node: there is no Web Worker here, so the computer thinks in this thread behind the same messages.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ComputerSession } from "../../src/client/computer-session.js";
import { ComputerPlayer } from "../../src/engine/ai/player.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
import { getHistoryLines } from "../../src/engine/notation.js";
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
