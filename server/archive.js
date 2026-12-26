// Every game played, kept for the admin page (src/client/admin.js): a SQLite database (Node's own node:sqlite).
// Unlike store.js, which holds the games being played now, nothing here is ever deleted.
//
// A game is its plies, as the history writes them (src/engine/notation.js): the text the page can load. Games made
// by rewinding and playing something else are branches: games of their own, with a parent, and the number of plies
// they share with it (fork_ply). A game and all its branches are a family (root_id: the first one).
//
// Whoever plays a game (an online room, a browser tab, a review) just hands over all its plies after each move,
// with the id of any game in the family: record() works out whether they are nothing new (the start of a game
// there already), a game going on (its writer's own), or a new branch. So sending the same plies twice is harmless.

import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { createInitialState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { getHistoryLines, parseMoveText } from "../src/engine/notation.js";

/**
 * @typedef {"online" | "computer" | "single" | "review"} GameKind
 * @typedef {{ id: string, writer: string, kind: GameKind, level?: string | null, color?: string | null,
 *   code?: string | null, hintLevel?: string | null }} GameInfo
 * @typedef {{ id: string, root_id: string, parent_id: string | null, fork_ply: number, kind: GameKind, writer: string,
 *   level: string | null, color: string | null, code: string | null, hint_level: string | null, started_at: number,
 *   updated_at: number, plies: string, ply_count: number, result: string | null, winner: string | null }} GameRow
 */

// Not worth keeping before White has moved (Black's move 0, then White's move 1)
const MIN_PLIES = 2;
const MAX_PLIES = 1500;
// The database stops growing here (4 KB pages: 400 MB, some 100,000 games), as anyone can send games
const MAX_PAGES = 100000;

class GameArchive {
	// file: where the database is, or ":memory:". now: the clock (tests pass their own).
	constructor(file = ":memory:", now = Date.now) {
		if (file != ":memory:") { mkdirSync(path.dirname(path.resolve(file)), { recursive: true }); }
		this.now = now;
		this.persistent = file != ":memory:";
		this.db = new DatabaseSync(file);
		this.db.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA max_page_count = ${MAX_PAGES};
			CREATE TABLE IF NOT EXISTS games (
				id TEXT PRIMARY KEY, root_id TEXT NOT NULL, parent_id TEXT, fork_ply INTEGER NOT NULL,
				kind TEXT NOT NULL, writer TEXT NOT NULL, level TEXT, color TEXT, code TEXT, hint_level TEXT,
				started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
				plies TEXT NOT NULL, ply_count INTEGER NOT NULL, result TEXT, winner TEXT
			) STRICT;
			CREATE INDEX IF NOT EXISTS games_root ON games (root_id);
		`);
	}

	// Save a game as it is now: all its plies, already known to be a real game (see checkGame), and how it ended.
	// info.id: a game of its family, or a new id for a new game. Returns the id of the game that holds these plies,
	// or null if there are too few to keep.
	/** @param {GameInfo} info @param {string[]} plies @param {{ result?: string | null, winner?: string | null }} [end] */
	record(info, plies, { result = null, winner = null } = {}) {
		if (plies.length < MIN_PLIES) { return null; }
		const now = this.now();
		const add = (/** @type {string} */ id, /** @type {string} */ rootId, /** @type {string | null} */ parentId, forkPly = 0) => {
			this.db.prepare(`INSERT INTO games (id, root_id, parent_id, fork_ply, kind, writer, level, color, code, hint_level,
				started_at, updated_at, plies, ply_count, result, winner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
				.run(id, rootId, parentId, forkPly, info.kind, info.writer, info.level ?? null, info.color ?? null, info.code ?? null,
					info.hintLevel ?? null, now, now, plies.join("\n"), plies.length, result, winner);
			return id;
		};
		const known = this.row(info.id);
		if (!known) { return add(info.id, info.id, null); }

		const family = this.family(known.root_id).map(row => {
			const its = row.plies.split("\n");
			return { row, length: its.length, shared: sharedPlies(its, plies) };
		});
		// Nothing new: a game there already goes at least this far, the same way
		const same = family.find(g => g.shared == plies.length);
		if (same) { return same.row.id; }
		// The writer's own game, going on
		const mine = family.find(g => g.shared == g.length && g.row.writer == info.writer);
		if (mine) {
			this.db.prepare("UPDATE games SET plies = ?, ply_count = ?, updated_at = ?, result = ?, winner = ? WHERE id = ?")
				.run(plies.join("\n"), plies.length, now, result, winner, mine.row.id);
			return mine.row.id;
		}
		// A new branch, off the game that the last shared position belongs to: of the games that follow it furthest,
		// the one that played it rather than a branch that only starts with it
		const byId = new Map(family.map(g => [g.row.id, g]));
		let parent = family.reduce((best, g) => g.shared > best.shared ? g : best);
		const shared = parent.shared;
		while (parent.row.parent_id !== null && shared <= parent.row.fork_ply) {
			parent = byId.get(parent.row.parent_id) ?? parent;
		}
		return add(randomUUID(), known.root_id, parent.row.id, shared);
	}

	/** @param {string} id @returns {GameRow | null} */
	row(id) {
		return /** @type {any} */ (this.db.prepare("SELECT * FROM games WHERE id = ?").get(id)) ?? null;
	}

	/** @param {string} rootId @returns {GameRow[]} */
	family(rootId) {
		return /** @type {any} */ (this.db.prepare("SELECT * FROM games WHERE root_id = ? ORDER BY started_at, rowid").all(rootId));
	}

	// One game for the page to show, or null
	/** @param {string} id */
	get(id) {
		const row = this.row(id);
		return row && { ...summary(row), plies: row.plies.split("\n") };
	}

	// Every game without its plies, oldest first
	list() {
		return this.db.prepare(`SELECT id, parent_id, fork_ply, kind, level, color, code, started_at, updated_at, ply_count,
			result, winner FROM games ORDER BY started_at, rowid`).all().map(row => summary(/** @type {any} */ (row)));
	}

	close() {
		this.db.close();
	}
}

/** @param {GameRow} row */
function summary(row) {
	return { id: row.id, parent: row.parent_id, forkPly: row.fork_ply, kind: row.kind, level: row.level, color: row.color,
		code: row.code, startedAt: row.started_at, updatedAt: row.updated_at, plyCount: row.ply_count, result: row.result,
		winner: row.winner };
}

// How many plies two games start with in common
/** @param {string[]} a @param {string[]} b */
function sharedPlies(a, b) {
	let n = 0;
	while (n < a.length && n < b.length && a[n] == b[n]) { n++; }
	return n;
}

// How a game ended, for record(): the side to move is the one that lost (as in status-view.js gameOver)
/** @param {import("../src/engine/state.js").GameState} state */
function gameEnd(state) {
	const winner = !state.result || state.result == "stalemate" ? null : state.turnColor == "w" ? "b" : "w";
	return { result: state.result, winner };
}

// Plies sent by a browser: play them through. Returns how the game ended ({ result, winner }), or null if they
// aren't a game, or aren't written just as the engine writes them.
/** @param {unknown} plies */
function checkGame(plies) {
	if (!Array.isArray(plies) || plies.length > MAX_PLIES || !plies.every(p => typeof p == "string" && p.length < 200)) { return null; }
	const state = createInitialState();
	for (const [i, ply] of plies.entries()) {
		const { turn, ...move } = parseMoveText(ply);
		// (whether the game is over takes most of the time to work out, and matters only at the end)
		if (!applyMove(state, move, { result: i == plies.length - 1 }).ok) { return null; }
	}
	const written = getHistoryLines(state.history);
	return written.length == plies.length && written.every((ply, i) => ply == plies[i]) ? gameEnd(state) : null;
}

// The archive in this file; or, if it can't be opened, one in memory, so that games can still be played
/** @param {string} file @param {(text: string) => void} [log] */
function openArchive(file, log = () => {}) {
	try {
		return new GameArchive(file);
	} catch (err) {
		log("Games WON'T be kept: couldn't open the database " + file + ": " + err);
		return new GameArchive();
	}
}

export { GameArchive, openArchive, checkGame, gameEnd };
