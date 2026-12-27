// Every game played, kept for the games page (src/client/games-page.js): a SQLite database (Node's own node:sqlite).
// Unlike store.js, which holds the games being played now, nothing here is ever deleted.
//
// A game is its plies, as the history writes them (src/engine/notation.js): the text the page can load. Games made
// by rewinding and playing something else are branches: games of their own, with a parent, and the number of plies
// they share with it (fork_ply). A game and all its branches are a family (root_id: the first one).
//
// Whoever plays a game (an online room, a browser tab, a review) just hands over all its plies after each move,
// with the id of any game in the family: record() works out whether they are nothing new (the start of a game
// there already), a game going on (its writer's own), or a new branch. So sending the same plies twice is harmless.
//
// white_user, black_user: who played, if they were signed in (users.js ids; both are the same person in a
// single-player game). list() and get() are open to anyone, so they don't give them; gamesOf() is for the player.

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
 *   code?: string | null, hintLevel?: string | null, users?: { w?: string | null, b?: string | null } }} GameInfo
 * @typedef {{ id: string, root_id: string, parent_id: string | null, fork_ply: number, kind: GameKind, writer: string,
 *   level: string | null, color: string | null, code: string | null, hint_level: string | null, started_at: number,
 *   updated_at: number, plies: string, ply_count: number, result: string | null, winner: string | null,
 *   white_user: string | null, black_user: string | null }} GameRow
 */

// Not worth keeping before White has moved (Black's move 0, then White's move 1)
const MIN_PLIES = 2;
const MAX_PLIES = 1500;
// No more games are kept once the database is this big (4 KB pages: 400 MB, some 100,000 games), as anyone can send
// them. It may still grow by a tenth, so that players can go on signing in and their results counting.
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
			PRAGMA max_page_count = ${MAX_PAGES * 1.1};
			PRAGMA secure_delete = ON;
			CREATE TABLE IF NOT EXISTS games (
				id TEXT PRIMARY KEY, root_id TEXT NOT NULL, parent_id TEXT, fork_ply INTEGER NOT NULL,
				kind TEXT NOT NULL, writer TEXT NOT NULL, level TEXT, color TEXT, code TEXT, hint_level TEXT,
				started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
				plies TEXT NOT NULL, ply_count INTEGER NOT NULL, result TEXT, winner TEXT
			) STRICT;
			CREATE INDEX IF NOT EXISTS games_root ON games (root_id);
		`);
		// (added since the first games were saved)
		const columns = this.db.prepare("PRAGMA table_info(games)").all().map(c => c.name);
		for (const column of ["white_user", "black_user"]) {
			if (!columns.includes(column)) { this.db.exec("ALTER TABLE games ADD COLUMN " + column + " TEXT"); }
			this.db.exec("CREATE INDEX IF NOT EXISTS games_" + column + " ON games (" + column + ")");
		}
	}

	// Save a game as it is now: all its plies, already known to be a real game (see checkGame), and how it ended.
	// info.id: a game of its family, or a new id for a new game. Returns the id of the game that holds these plies,
	// or null if there are too few to keep.
	/** @param {GameInfo} info @param {string[]} plies @param {{ result?: string | null, winner?: string | null }} [end] */
	record(info, plies, { result = null, winner = null } = {}) {
		if (plies.length < MIN_PLIES) { return null; }
		const now = this.now();
		const add = (/** @type {string} */ id, /** @type {string} */ rootId, /** @type {string | null} */ parentId, forkPly = 0) => {
			if (this.pagesUsed() >= MAX_PAGES) { throw new Error("no room for more games"); }
			this.db.prepare(`INSERT INTO games (id, root_id, parent_id, fork_ply, kind, writer, level, color, code, hint_level,
				started_at, updated_at, plies, ply_count, result, winner, white_user, black_user)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
				.run(id, rootId, parentId, forkPly, info.kind, info.writer, info.level ?? null, info.color ?? null, info.code ?? null,
					info.hintLevel ?? null, now, now, plies.join("\n"), plies.length, result, winner, info.users?.w ?? null, info.users?.b ?? null);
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
			// (a player who has signed in since it began is added; one who was there stays)
			this.db.prepare(`UPDATE games SET plies = ?, ply_count = ?, updated_at = ?, result = ?, winner = ?,
				white_user = coalesce(white_user, ?), black_user = coalesce(black_user, ?) WHERE id = ?`)
				.run(plies.join("\n"), plies.length, now, result, winner, info.users?.w ?? null, info.users?.b ?? null, mine.row.id);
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

	// A game ended some other way than by a move (protocol.js RESULT)
	/** @param {string} id @param {{ result: string, winner: string }} end */
	finish(id, { result, winner }) {
		this.db.prepare("UPDATE games SET result = ?, winner = ?, updated_at = ? WHERE id = ? AND result IS NULL").run(result, winner, this.now(), id);
	}

	pagesUsed() {
		const pragma = (/** @type {string} */ name) => Number(Object.values(this.db.prepare("PRAGMA " + name).get() ?? {})[0]);
		return pragma("page_count") - pragma("freelist_count");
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

	// The games a user played, newest first, each with their side (null: both) and who the opponent was (a user's id)
	/** @param {string} userId */
	gamesOf(userId) {
		return this.db.prepare(`SELECT id, parent_id, fork_ply, kind, level, color, started_at, updated_at, ply_count, result, winner,
			white_user, black_user FROM games WHERE white_user = ?1 OR black_user = ?1 ORDER BY started_at DESC, rowid DESC`).all(userId)
			.map(row => {
				const both = row.white_user == row.black_user;
				const side = both ? null : row.white_user == userId ? "w" : "b";
				return { ...summary(/** @type {any} */ (row)), side, opponent: /** @type {string | null} */ (both ? null : side == "w" ? row.black_user : row.white_user) };
			});
	}

	close() {
		this.db.close();
	}
}

/** @param {GameRow} row */
function summary(row) {
	return { id: row.id, parent: row.parent_id, forkPly: row.fork_ply, kind: row.kind, level: row.level, color: row.color,
		startedAt: row.started_at, updatedAt: row.updated_at, plyCount: row.ply_count, result: row.result,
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
