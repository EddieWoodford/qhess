// The opening book (src/engine/ai/book.js, book-data.js) and the Expert level that plays from it; and the
// search's exact scores for the best few root turns (Level exact), which the book is built with.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, cloneState } from "../../src/engine/state.js";
import { applyMove } from "../../src/engine/game.js";
import { legalTurns, blankMove } from "../../src/engine/turns.js";
import { positionKey } from "../../src/engine/position-hash.js";
import { evaluate } from "../../src/engine/ai/evaluate.js";
import { Searcher, SearchJob, LEVELS } from "../../src/engine/ai/search.js";
import { mirrorFiles, canonicalKey, readBook, bookChoice, loadBook } from "../../src/engine/ai/book.js";
import { ComputerPlayer } from "../../src/engine/ai/player.js";
import { exampleGame, moveFromLine } from "./helpers.js";

// The position after Black's move-0 pass (where the book starts), and after these lines of an example game
function start() {
	const state = createInitialState();
	applyMove(state, blankMove());
	return state;
}
function exampleBefore(name, plies) {
	const state = createInitialState();
	for (const line of exampleGame(name).lines.slice(0, plies)) {
		assert.deepEqual(applyMove(state, moveFromLine(line)), { ok: true }, line);
	}
	return state;
}

// The state after a turn given by its squares
function after(state, from, to) {
	const turn = legalTurns(state, { potentialChecks: false })
		.find(t => t.move.from?.join() == from.join() && t.move.to?.join() == to.join());
	assert.ok(turn, "the turn " + from + " -> " + to + " is legal");
	return turn.after;
}

test("mirror image: flipped twice is the same position; a-pawn and h-pawn moves have the same book key", () => {
	const s = start();
	const state = exampleBefore("01_short_opening.txt", 8);
	assert.equal(positionKey(mirrorFiles(mirrorFiles(state))), positionKey(state));
	assert.notEqual(positionKey(mirrorFiles(state)), positionKey(state));
	assert.equal(canonicalKey(mirrorFiles(state)), canonicalKey(state));
	const a3 = after(s, [6, 0], [5, 0]), h3 = after(s, [6, 7], [5, 7]);
	assert.notEqual(positionKey(a3), positionKey(h3));
	assert.equal(canonicalKey(a3), canonicalKey(h3));
});

test("mirror image: the same evaluation, the same turns, and the same search score", () => {
	const state = exampleBefore("01_short_opening.txt", 8);
	const mirror = mirrorFiles(state);
	assert.ok(Math.abs(evaluate(mirror) - evaluate(state)) < 1e-6); // (sums in another order)
	const keys = s => legalTurns(s, { potentialChecks: false }).map(t => canonicalKey(t.after)).sort((a, b) => a - b);
	assert.deepEqual(keys(mirror), keys(state));
	const level = { depth: 2, randomness: 0, quiescence: 4 };
	const score = s => /** @type {number} */ (new Searcher().chooseTurn(s, level, () => 0.5)?.score);
	assert.ok(Math.abs(score(mirror) - score(state)) < 1e-6);
});

test("exact: the best few root turns score as if each were searched with a full window", () => {
	const state = exampleBefore("01_short_opening.txt", 14);
	const scores = exact => {
		const job = new SearchJob(new Searcher(), state, { depth: 2, randomness: 0, quiescence: 4, exact }, () => 0.5);
		while (job.step(Infinity) === undefined) { /* until done */ }
		return job.scored.map(s => s.score);
	};
	const all = scores(Infinity), top = scores(4);
	assert.deepEqual(top.slice(0, 4), all.slice(0, 4)); // (scores only: turns that tie may come in either order)
	assert.ok(top.slice(4).every(score => score <= top[3]), "the rest no better than the fourth");
});

test("readBook: a turn into a position the book has scores as the best turn from there", () => {
	const k = n => n.toString(36);
	// A: to B 10, to C 5. B (the opponent to move): to D 30. So A -> B is really -30, and A's best is C.
	const book = readBook({ depth: 4, exact: 2, positions: { [k(1)]: k(2) + ":10," + k(3) + ":5", [k(2)]: k(4) + ":30" } });
	assert.deepEqual(book.positions.get(1), [{ key: 2, score: -30 }, { key: 3, score: 5 }]);
	assert.deepEqual(book.positions.get(2), [{ key: 4, score: 30 }]);
	assert.equal(book.depth, 4);
	// The opponent's replies the book answers count too, though the position they're made from isn't in the book:
	// after A -> C they can reply to E, worth only -80 to A's side
	const answered = readBook({ depth: 4, exact: 2, positions: { [k(1)]: k(3) + ":5", [k(5)]: k(6) + ":-80" }, replies: { [k(3)]: k(5) } });
	assert.deepEqual(answered.positions.get(1), [{ key: 3, score: -80 }]);
});

test("bookChoice: plays the book's turn (either mirror image), else null", () => {
	const s = start();
	const b3 = after(s, [6, 1], [5, 1]);
	const book = readBook({ depth: 5, exact: 1, positions: { [canonicalKey(s).toString(36)]: canonicalKey(b3).toString(36) + ":40" } });
	const seen = new Set();
	for (const r of [0, 0.99]) {
		const choice = bookChoice(book, s, () => r);
		assert.ok(choice);
		assert.equal(choice.book, true);
		assert.equal(choice.depth, 5);
		assert.equal(choice.score, 40);
		seen.add(choice.move.from?.join() + " " + choice.move.to?.join());
	}
	assert.deepEqual([...seen].sort(), ["6,1 5,1", "6,6 5,6"], "b3 or its mirror image g3");
	assert.equal(bookChoice(book, b3, () => 0), null);
	// In a search: a book level plays it without searching; another level searches
	const searcher = new Searcher();
	searcher.book = book;
	const fromBook = searcher.chooseTurn(s, { depth: 2, randomness: 0, book: true }, () => 0);
	assert.equal(fromBook?.book, true);
	assert.equal(fromBook?.nodes, 0);
	const searched = searcher.chooseTurn(s, { depth: 1, randomness: 0 }, () => 0);
	assert.equal(searched?.book, undefined);
	assert.ok((searched?.nodes ?? 0) > 0);
});

test("the book: every turn in it is a legal turn from its position (the first positions, reached through it)", async () => {
	const book = await loadBook();
	const root = start();
	assert.ok(book.positions.has(canonicalKey(root)), "the book starts at the position after the pass");
	const queue = [root];
	const done = new Set();
	while (queue.length > 0 && done.size < 40) {
		const state = /** @type {any} */ (queue.shift());
		const key = canonicalKey(state);
		const turns = book.positions.get(key);
		if (!turns || done.has(key)) { continue; }
		done.add(key);
		const byKey = new Map(legalTurns(state, { potentialChecks: false, results: false }).map(t => [canonicalKey(t.after), t]));
		for (const turn of turns) {
			const legal = byKey.get(turn.key);
			assert.ok(legal, "a book turn is legal (else the book was built with other rules or keys: rebuild it)");
			queue.push(legal.after); // (in the book only if it also plays the other side from here)
			if (queue.length < 200) {
				queue.push(...legalTurns(legal.after, { potentialChecks: false, results: false }).map(t => t.after));
			}
		}
	}
	assert.equal(done.size, 40);
});

test("Expert: loads the book and answers from it at once", async () => {
	assert.equal(LEVELS.expert.book, true);
	/** @type {any[]} */
	const replies = [];
	const p = new ComputerPlayer(reply => replies.push(reply), fn => setTimeout(fn, 0));
	p.receive({ type: "choose", id: 1, history: "0b. ", level: "expert" });
	p.receive({ type: "stop" }); // waits for the book too: the answer to 1 never comes
	p.receive({ type: "choose", id: 2, history: "0b. ", level: "expert" });
	const deadline = Date.now() + 10000;
	while (replies.length == 0 && Date.now() < deadline) { await new Promise(r => setTimeout(r, 10)); }
	assert.equal(replies.length, 1);
	assert.equal(replies[0].id, 2);
	assert.equal(replies[0].book, true);
	assert.equal(replies[0].nodes, 0);
	const state = start();
	assert.deepEqual(applyMove(cloneState(state), replies[0].move), { ok: true });
});
