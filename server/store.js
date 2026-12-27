// Where the games being played are kept, until they are over (archive.js keeps every game for good): in the archive's
// database, so that they go on after the server restarts (SqliteGameStore), or only in memory (MemoryGameStore: tests).
//
// A game record is plain JSON:
//   {
//     id:        the game's id in the archive (archive.js)
//     code:      "TIGER-42"
//     createdAt, updatedAt:   milliseconds since 1970
//     seats:     { w: { token } | null, b: { token } | null }   who holds each colour
//     joinedColor: "w" | "b" | null   the seat the second player joined (rooms.js retakableSeat)
//     hintLevel: "none" | "collapses" | "moves" | "captures"   the creator's Hint Level, for both players
//     moves:     [ move, ... ]   every accepted move, in order (see src/shared/protocol.js)
//   }
// The game position is never stored: it is rebuilt by replaying the moves through the engine.

class MemoryGameStore {
	constructor() {
		this.games = new Map();
	}

	async get(code) {
		const record = this.games.get(code);
		return record ? structuredClone(record) : null;
	}

	async save(record) {
		this.games.set(record.code, structuredClone(record));
	}

	async delete(code) {
		this.games.delete(code);
	}

	async has(code) {
		return this.games.has(code);
	}

	// Every game
	async all() {
		return [...this.games.values()].map(record => structuredClone(record));
	}
}

class SqliteGameStore {
	/** @param {import("./archive.js").GameArchive} archive  whose database to use */
	constructor(archive) {
		this.db = archive.db;
		this.db.exec("CREATE TABLE IF NOT EXISTS live_games (code TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT");
	}

	async get(code) {
		const row = this.db.prepare("SELECT record FROM live_games WHERE code = ?").get(code);
		return row ? JSON.parse(String(row.record)) : null;
	}

	async save(record) {
		this.db.prepare("INSERT INTO live_games (code, record) VALUES (?1, ?2) ON CONFLICT (code) DO UPDATE SET record = ?2")
			.run(record.code, JSON.stringify(record));
	}

	async delete(code) {
		this.db.prepare("DELETE FROM live_games WHERE code = ?").run(code);
	}

	async has(code) {
		return this.db.prepare("SELECT 1 FROM live_games WHERE code = ?").get(code) !== undefined;
	}

	async all() {
		return this.db.prepare("SELECT record FROM live_games").all().map(row => JSON.parse(String(row.record)));
	}
}

export { MemoryGameStore, SqliteGameStore };
