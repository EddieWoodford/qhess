// Elo ratings from rated games. People and the computer's levels are on one scale: a level is an opponent whose rating
// never changes (level-info.js: from games between the levels, so perhaps not quite right against people).
//
// What each game did is kept (users.js rated_results), with what everything needed to work it out again: should the
// formula or the levels' ratings change, all of it can be.

import { createHash } from "node:crypto";
import { LEVEL_INFO } from "../src/client/level-info.js";

/** @typedef {{ user: string } | { level: string }} Player  a person (their id), or the computer */
/** @typedef {{ before: number, after: number }} Change */

// How far one game can move a rating: further for a player's first games, to find their level sooner
const NEW_PLAYER_GAMES = 20;
const K_NEW = 40;
const K = 20;

// The share of the points a player rated `mine` should get against one rated `theirs`
/** @param {number} mine @param {number} theirs */
function expectedScore(mine, theirs) {
	return 1 / (1 + 10 ** ((theirs - mine) / 400));
}

/** @param {number} mine @param {number} theirs @param {number} score  0, 0.5 or 1 @param {number} gamesBefore */
function ratingChange(mine, theirs, score, gamesBefore) {
	return (gamesBefore < NEW_PLAYER_GAMES ? K_NEW : K) * (score - expectedScore(mine, theirs));
}

class Ratings {
	/** @param {import("./users.js").UserStore} users */
	constructor(users) {
		this.users = users;
		this.db = users.db;
	}

	// A player's rating now, and how many rated games made it
	/** @param {Player} player */
	standing(player) {
		if ("level" in player) { return { rating: LEVEL_INFO[player.level].elo, games: Infinity }; }
		const user = this.users.get(player.user);
		return user && { rating: user.rating, games: user.rated_games };
	}

	// A rated game is over: change its players' ratings. winner: null for a draw. reason: how it ended (protocol.js RESULT).
	// bot: what is needed to check the computer's moves (bots.js). Returns the changes, or null if it doesn't count: it has
	// already, or it is a win against the computer in exactly the moves of an earlier one.
	/**
	 * @param {{ gameId: string, players: { w: Player, b: Player }, winner: "w" | "b" | null, reason: string, plies: string[],
	 *   bot?: object | null }} game @returns {{ w: Change, b: Change } | null}
	 */
	settle({ gameId, players: { w, b }, winner, reason, plies, bot = null }) {
		return this.users.transaction(() => {
			const white = this.standing(w), black = this.standing(b);
			if (!white || !black || this.db.prepare("SELECT 1 FROM rated_results WHERE game_id = ?").get(gameId)) { return null; }
			const score = winner === null ? 0.5 : winner == "w" ? 1 : 0;
			const hash = createHash("sha256").update(plies.join("\n")).digest("hex");
			const level = "level" in w ? w.level : "level" in b ? b.level : null;
			const ids = { w: "user" in w ? w.user : null, b: "user" in b ? b.user : null };
			if (level !== null && winner !== null && ids[winner] !== null && this.db.prepare(`SELECT 1 FROM rated_results
				WHERE plies_hash = ? AND level = ? AND white_score = ? AND (white_user = ? OR black_user = ?)`).get(hash, level, score, ids[winner], ids[winner])) {
				return null;
			}
			const change = {
				w: ids.w === null ? 0 : ratingChange(white.rating, black.rating, score, white.games),
				b: ids.b === null ? 0 : ratingChange(black.rating, white.rating, 1 - score, black.games),
			};
			this.db.prepare(`INSERT INTO rated_results (game_id, ended_at, white_user, black_user, level, reason, white_score, white_before,
				black_before, white_change, black_change, plies_hash, bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
				.run(gameId, this.users.now(), ids.w, ids.b, level, reason, score, white.rating, black.rating, change.w, change.b, hash, bot && JSON.stringify(bot));
			for (const color of /** @type {const} */ (["w", "b"])) {
				this.db.prepare("UPDATE users SET rating = rating + ?, rated_games = rated_games + 1 WHERE id = ?").run(change[color], ids[color]);
			}
			return { w: { before: white.rating, after: white.rating + change.w }, b: { before: black.rating, after: black.rating + change.b } };
		});
	}

	// What a game did to the rating of the player of this side, or null if it wasn't rated (or didn't count)
	/** @param {string} gameId @param {string | null} side @returns {Change | null} */
	changeOf(gameId, side) {
		const row = /** @type {any} */ (this.db.prepare("SELECT * FROM rated_results WHERE game_id = ?").get(gameId));
		if (!row || side === null) { return null; }
		const before = side == "w" ? row.white_before : row.black_before;
		return { before, after: before + (side == "w" ? row.white_change : row.black_change) };
	}
}

export { Ratings, expectedScore, ratingChange, NEW_PLAYER_GAMES };
