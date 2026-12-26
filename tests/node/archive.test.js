// server/archive.js: the saved games, and which game (or new branch) a list of plies belongs to

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GameArchive, openArchive, checkGame } from "../../server/archive.js";
import { exampleGames, exampleGame } from "./helpers.js";

// Plies needn't be real here: a letter each
const plies = text => [...text];
const OWN = { id: "game", writer: "me", kind: /** @type {const} */ ("single") };

function setup() {
	let time = 1000;
	const archive = new GameArchive(":memory:", () => time++);
	return { archive, save: (text, info = {}) => /** @type {string} */ (archive.record({ ...OWN, ...info }, plies(text))),
		text: id => archive.get(id)?.plies.join("") };
}

test("a game goes on as one game, from White's first move", () => {
	const { archive, save, text } = setup();
	assert.equal(save("0"), null);
	assert.equal(archive.list().length, 0);
	for (const t of ["0a", "0ab", "0abc", "0abc"]) { assert.equal(save(t), "game"); }
	assert.equal(archive.list().length, 1);
	assert.equal(text("game"), "0abc");
	const [game] = archive.list();
	assert.ok(game.startedAt < game.updatedAt);
});

test("a rewind makes a branch only once something else is played, and leaves the original as it was", () => {
	const { archive, save, text } = setup();
	save("0abcdef");
	for (const t of ["0ab", "0abc"]) { assert.equal(save(t), "game"); } // rewound, and the same move again
	assert.equal(archive.list().length, 1);
	const branch = save("0abX");
	assert.notEqual(branch, "game");
	assert.equal(save("0abXY"), branch); // the branch goes on, though sent with the original's id
	assert.equal(text("game"), "0abcdef");
	assert.equal(text(branch), "0abXY");
	const { parent, forkPly } = /** @type {any} */ (archive.get(branch));
	assert.deepEqual({ parent, forkPly }, { parent: "game", forkPly: 3 });
	assert.equal(save("0abcdefg"), "game"); // back along the original, and on from its end
	assert.equal(archive.list().length, 2);
});

test("a branch hangs off the game its position belongs to", () => {
	const { archive, save } = setup();
	save("0abcdef");
	const b = save("0abcXYZ");
	const of = id => { const g = /** @type {any} */ (archive.get(id)); return [g.parent, g.forkPly]; };
	assert.deepEqual(of(save("0abcXYQ", { id: b })), [b, 6]);    // from within b's own moves
	assert.deepEqual(of(save("0aM", { id: b })), ["game", 2]);   // from before b began
	assert.deepEqual(of(save("0abcN", { id: b })), ["game", 4]); // from just where b began: beside it
	assert.deepEqual(of(save("0abcdN", { id: b })), ["game", 5]);
});

test("someone else's game is never changed: going on from its end is a branch too", () => {
	const { archive, save, text } = setup();
	save("0abc");
	const review = { writer: "reviewer", kind: "review" };
	assert.equal(save("0abc", review), "game");
	const id = save("0abcd", review);
	assert.notEqual(id, "game");
	assert.equal(save("0abcde", review), id);
	assert.equal(text("game"), "0abc");
	const g = /** @type {any} */ (archive.get(id));
	assert.deepEqual([g.parent, g.forkPly, g.kind], ["game", 4, "review"]);
	const again = save("0abcdX", { ...review, writer: "another day" });
	assert.equal(archive.get(again)?.parent, id);
});

test("the example games check out, with how they ended; others don't", () => {
	for (const { name, lines } of exampleGames()) { assert.ok(checkGame(lines), name); }
	assert.equal(checkGame(exampleGame("06_checkmate.txt").lines)?.result, "checkmate");
	assert.deepEqual(checkGame(exampleGame("08_stalemate.txt").lines), { result: "stalemate", winner: null });
	const opening = exampleGame("01_short_opening.txt").lines.slice(0, 3);
	assert.deepEqual(checkGame(opening), { result: null, winner: null });
	assert.deepEqual(checkGame([...opening, "2w. resigns"]), { result: "resigned", winner: "b" });
	for (const bad of [null, "0b.", [1], ["0b.", "1w. e2e7"], ["0b.", opening[1] + " <script>"], Array(2000).fill("0b.")]) {
		assert.equal(checkGame(bad), null);
	}
});

test("the database is kept in its file; one that can't be opened is replaced by memory", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-archive-"));
	try {
		const file = path.join(dir, "sub", "games.db");
		const first = openArchive(file);
		first.record(OWN, plies("0abc"));
		first.close();
		const second = openArchive(file);
		assert.equal(second.list().length, 1);
		assert.ok(second.persistent);
		second.close();
		writeFileSync(path.join(dir, "file"), "");
		/** @type {string[]} */
		const said = [];
		const none = openArchive(path.join(dir, "file", "games.db"), t => said.push(t));
		assert.ok(!none.persistent && said.length == 1);
		none.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
