// The players who sign in, in the archive's database (archive.js). Nothing here says who anyone is:
//
//   users       a random id, a name (made up, until the player changes it: names.js), and their rating
//   identities  how they sign in: a scrambled id -> the user. It is an HMAC of what the sign-in service calls them
//               (or of their email address), made with a secret that isn't in the database (accounts.js), so the
//               database alone can't be checked against a list of email addresses.
//   sessions    the browsers signed in: a hash of the token in each one's cookie
//   rated_results  what each rated game did to its players' ratings (ratings.js)
//
// The games (archive.js) and rated results point at users by id. When someone deletes their account
// those say DELETED instead.

import { randomBytes, randomUUID, createHash } from "node:crypto";
import { randomName, nameKey, checkName } from "./names.js";

/** @typedef {{ id: string, name: string, rating: number, rated_games: number, created_at: number }} User */

const DAY = 24 * 60 * 60 * 1000;
const SESSION_MS = 90 * DAY;
// How many times a day a name can be changed
const RENAMES_A_DAY = 3;
// A new player's rating: about the Medium level's (level-info.js)
const FIRST_RATING = 1000;
// In place of a user's id, once they have deleted their account
const DELETED = "deleted";

const hashToken = (/** @type {string} */ token) => createHash("sha256").update(token).digest("hex");

class UserStore {
	// archive: whose database to use, and its clock
	/** @param {import("./archive.js").GameArchive} archive */
	constructor(archive) {
		this.db = archive.db;
		this.now = archive.now;
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS users (
				id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, rating REAL NOT NULL,
				rated_games INTEGER NOT NULL, created_at INTEGER NOT NULL,
				renames INTEGER NOT NULL DEFAULT 0, renames_since INTEGER NOT NULL DEFAULT 0
			) STRICT;
			CREATE TABLE IF NOT EXISTS identities (
				key TEXT PRIMARY KEY, provider TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL
			) STRICT;
			CREATE INDEX IF NOT EXISTS identities_user ON identities (user_id);
			CREATE TABLE IF NOT EXISTS sessions (
				token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL
			) STRICT;
			CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
			CREATE TABLE IF NOT EXISTS rated_results (
				game_id TEXT PRIMARY KEY, ended_at INTEGER NOT NULL, white_user TEXT, black_user TEXT, level TEXT,
				reason TEXT NOT NULL, white_score REAL NOT NULL, white_before REAL NOT NULL, black_before REAL NOT NULL,
				white_change REAL NOT NULL, black_change REAL NOT NULL, plies_hash TEXT NOT NULL, bot TEXT
			) STRICT;
			CREATE INDEX IF NOT EXISTS rated_results_white ON rated_results (white_user);
			CREATE INDEX IF NOT EXISTS rated_results_black ON rated_results (black_user);
		`);
	}

	/** @param {string | null | undefined} id @returns {User | null} */
	get(id) {
		return id ? /** @type {any} */ (this.db.prepare("SELECT id, name, rating, rated_games, created_at FROM users WHERE id = ?").get(id)) ?? null : null;
	}

	// The user who signs in with this scrambled id, made now if there isn't one
	/** @param {string} key @param {string} provider @returns {User} */
	signIn(key, provider) {
		const known = this.byIdentity(key);
		if (known) { return known; }
		return this.transaction(() => {
			const id = randomUUID();
			this.db.prepare("INSERT INTO users (id, name, name_key, rating, rated_games, created_at) VALUES (?, ?, ?, ?, 0, ?)")
				.run(id, ...this.freeName(), FIRST_RATING, this.now());
			this.addIdentity(key, provider, id);
			return /** @type {User} */ (this.get(id));
		});
	}

	/** @param {string} key @returns {User | null} */
	byIdentity(key) {
		const row = /** @type {any} */ (this.db.prepare("SELECT user_id FROM identities WHERE key = ?").get(key));
		return this.get(row?.user_id);
	}

	// Let a user sign in this way as well. false if it signs in someone else.
	/** @param {string} userId @param {string} key @param {string} provider */
	link(userId, key, provider) {
		const owner = this.byIdentity(key);
		if (owner) { return owner.id == userId; }
		this.addIdentity(key, provider, userId);
		return true;
	}

	/** @param {string} key @param {string} provider @param {string} userId */
	addIdentity(key, provider, userId) {
		this.db.prepare("INSERT INTO identities (key, provider, user_id, created_at) VALUES (?, ?, ?, ?)").run(key, provider, userId, this.now());
	}

	// The ways a user signs in: ["google", "email"]
	/** @param {string} userId @returns {string[]} */
	providers(userId) {
		return this.db.prepare("SELECT DISTINCT provider FROM identities WHERE user_id = ? ORDER BY created_at, provider").all(userId)
			.map(row => String(row.provider));
	}

	// A made-up name nobody has, and its key
	/** @returns {[string, string]} */
	freeName() {
		for (let i = 0; ; i++) {
			const name = randomName() + (i < 50 ? "" : String(i)); // (longer numbers, should they ever run short)
			if (!this.nameTaken(nameKey(name))) { return [name, nameKey(name)]; }
		}
	}

	/** @param {string} key */
	nameTaken(key) {
		return this.db.prepare("SELECT 1 FROM users WHERE name_key = ?").get(key) !== undefined;
	}

	// Change a user's name. Returns what is wrong with the new one, or null once it's changed.
	/** @param {string} userId @param {unknown} text @returns {string | null} */
	rename(userId, text) {
		const { name, error } = checkName(text);
		if (name === undefined) { return error; }
		const row = /** @type {any} */ (this.db.prepare("SELECT name, name_key, renames, renames_since FROM users WHERE id = ?").get(userId));
		if (!row) { return "You're not signed in"; }
		if (row.name == name) { return null; }
		const key = nameKey(name);
		if (key != row.name_key && this.nameTaken(key)) { return "Someone else has that name"; }
		const today = this.now() - row.renames_since < DAY;
		if (today && row.renames >= RENAMES_A_DAY) { return "You've changed your name " + RENAMES_A_DAY + " times today. Try again tomorrow."; }
		this.db.prepare("UPDATE users SET name = ?, name_key = ?, renames = ?, renames_since = ? WHERE id = ?")
			.run(name, key, today ? row.renames + 1 : 1, today ? row.renames_since : this.now(), userId);
		return null;
	}

	////////////////////////////////
	// Sessions
	////////////////////////////////

	// Sign a browser in. Returns the token for its cookie, which isn't kept here.
	/** @param {string} userId */
	startSession(userId) {
		const token = randomBytes(32).toString("base64url");
		this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(this.now());
		this.db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(hashToken(token), userId, this.now() + SESSION_MS);
		return token;
	}

	// The user signed in with this token, or null
	/** @param {string | null | undefined} token */
	bySession(token) {
		if (!token) { return null; }
		const row = /** @type {any} */ (this.db.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?").get(hashToken(token), this.now()));
		return this.get(row?.user_id);
	}

	// Keep a session going, as it's being used. Returns whether its cookie should be sent again (once a day will do).
	/** @param {string} token */
	extendSession(token) {
		return this.db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at < ?")
			.run(this.now() + SESSION_MS, hashToken(token), this.now() + SESSION_MS - DAY).changes > 0;
	}

	/** @param {string} token */
	endSession(token) {
		this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
	}

	////////////////////////////////
	// Deleting an account
	////////////////////////////////

	// Everything about the user goes; their games and results stay, saying DELETED instead
	/** @param {string} userId */
	delete(userId) {
		this.transaction(() => {
			for (const table of ["games", "rated_results"]) {
				for (const column of ["white_user", "black_user"]) {
					this.db.prepare("UPDATE " + table + " SET " + column + " = ? WHERE " + column + " = ?").run(DELETED, userId);
				}
			}
			this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
			this.db.prepare("DELETE FROM identities WHERE user_id = ?").run(userId);
			this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
		});
		// (and out of the log of recent changes, which sqlite keeps in a file beside the database)
		this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	}

	// Do `work` all or nothing
	/** @template T @param {() => T} work @returns {T} */
	transaction(work) {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = work();
			this.db.exec("COMMIT");
			return result;
		} catch (err) {
			this.db.exec("ROLLBACK");
			throw err;
		}
	}
}

export { UserStore, DELETED, FIRST_RATING, SESSION_MS, RENAMES_A_DAY };
