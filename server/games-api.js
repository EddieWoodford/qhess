// The saved games (archive.js) over HTTP, for the page:
//
//   POST /api/games        save a game played in the browser (src/client/game-log.js). The body is JSON:
//                          { id, writer, kind, level, color, plies } (archive.js GameInfo). Answers { id }: the game that
//                          holds these plies, another than was sent if they made a branch. Anyone can.
//   GET  /api/games/<id>   one game, with its plies
//                          If the player is signed in (accounts.js), it is kept as theirs.
//   GET  /api/games        every game, without its plies: { games, persistent }
//
// All of it is open to anyone: the games hold no names, nor an online game's join code. The page may come from another address (GitHub Pages), so
// every answer lets any page read it (CORS).

import { checkGame } from "./archive.js";
import { Limit, addressOf } from "./limits.js";
import { readJson, TOO_LARGE } from "./http.js";

const GAMES_PATH = "/api/games";
const MAX_BODY_BYTES = 128 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BROWSER_KINDS = ["computer", "single", "review"];

// How many times a minute one address may save
const SAVES_A_MINUTE = 120;

/**
 * @param {{ archive: import("./archive.js").GameArchive, accounts?: import("./accounts.js").Accounts | null, log: (text: string) => void }} options
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
function gamesApi({ archive, accounts = null, log }) {
	const saves = new Limit(SAVES_A_MINUTE);

	return async (req, res) => {
		const answer = (/** @type {number} */ status, /** @type {object} */ body) => {
			res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
				...(accounts?.corsHeaders(req) ?? { "Access-Control-Allow-Origin": "*" }) });
			res.end(JSON.stringify(body));
		};
		const address = addressOf(req);
		const id = (req.url ?? "").slice(GAMES_PATH.length + 1);

		if (req.method == "POST" && !id) {
			if (saves.over(address)) { return answer(429, { error: "Too many games at once" }); }
			saves.add(address);
			const game = await readGame(req);
			if (game === TOO_LARGE) {
				res.setHeader("Connection", "close"); // and don't read the rest
				return answer(413, { error: "Too large" });
			}
			const end = game && checkGame(game.plies);
			if (!game || !end || (game.kind == "review" && !archive.row(game.id))) { return answer(400, { error: "Not a game" }); }
			// Whose game: against the computer their own side's, else both sides'
			const user = accounts?.userOf(req)?.id ?? null;
			const users = { w: game.color == "b" ? null : user, b: game.color == "w" ? null : user };
			try {
				return answer(200, { id: archive.record({ ...game, users }, game.plies, end) });
			} catch (err) {
				log("A game couldn't be kept: " + err);
				return answer(503, { error: "Couldn't save the game" });
			}
		}
		if (req.method != "GET") { return answer(405, { error: "Method not allowed" }); }

		if (id) {
			const game = archive.get(id);
			return game ? answer(200, game) : answer(404, { error: "There's no such game" });
		}
		return answer(200, { games: archive.list(), persistent: archive.persistent });
	};
}

// The game in a POST's body, its details checked (not yet its plies); null if it isn't one
/** @param {import("node:http").IncomingMessage} req */
async function readGame(req) {
	const body = await readJson(req, MAX_BODY_BYTES);
	if (body === TOO_LARGE) { return TOO_LARGE; }
	const { id, writer, kind, level = null, color = null, plies } = body ?? {};
	const ok = UUID.test(id) && UUID.test(writer) && BROWSER_KINDS.includes(kind)
		&& (level === null || (typeof level == "string" && /^[\w-]{1,20}$/.test(level))) && [null, "w", "b"].includes(color);
	return ok ? { id, writer, kind, level, color, plies } : null;
}

export { gamesApi, GAMES_PATH };
