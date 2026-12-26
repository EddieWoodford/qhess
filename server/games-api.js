// The saved games (archive.js) over HTTP, for the page:
//
//   POST /api/games        save a game played in the browser (src/client/game-log.js). The body is JSON:
//                          { id, writer, kind, level, color, plies } (archive.js GameInfo). Answers { id }: the game that
//                          holds these plies, another than was sent if they made a branch. Anyone can.
//   GET  /api/games/<id>   one game, with its plies
//   GET  /api/games        every game, without its plies: { games, persistent }
//
// All of it is open to anyone: the games hold no names, nor an online game's join code. The page may come from another address (GitHub Pages), so
// every answer lets any page read it (CORS).

import { checkGame } from "./archive.js";

const GAMES_PATH = "/api/games";
const MAX_BODY_BYTES = 128 * 1024;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BROWSER_KINDS = ["computer", "single", "review"];

// How many times a minute one address may save
const MINUTE = 60 * 1000;
const SAVES_A_MINUTE = 120;

// Counts what each address does. over(address): has it done it `limit` times in the last minute or so?
class Limit {
	/** @param {number} limit */
	constructor(limit) {
		this.limit = limit;
		/** @type {Map<string, number>} */
		this.counts = new Map();
		this.since = 0;
	}

	/** @param {string} address */
	over(address) {
		if (Date.now() - this.since > MINUTE) {
			this.counts.clear();
			this.since = Date.now();
		}
		return (this.counts.get(address) ?? 0) >= this.limit;
	}

	/** @param {string} address */
	add(address) {
		this.counts.set(address, (this.counts.get(address) ?? 0) + 1);
	}
}

/**
 * @param {{ archive: import("./archive.js").GameArchive, log: (text: string) => void }} options
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>}
 */
function gamesApi({ archive, log }) {
	const saves = new Limit(SAVES_A_MINUTE);

	return async (req, res) => {
		const answer = (/** @type {number} */ status, /** @type {object} */ body) => {
			res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
			res.end(JSON.stringify(body));
		};
		// (behind Railway's proxy every connection is the proxy's; it says whose it is)
		const address = String(req.headers["x-real-ip"] ?? req.socket.remoteAddress);
		const id = (req.url ?? "").slice(GAMES_PATH.length + 1);

		if (req.method == "POST" && !id) {
			if (saves.over(address)) { return answer(429, { error: "Too many games at once" }); }
			saves.add(address);
			const game = await readGame(req);
			if (game === "too large") {
				res.setHeader("Connection", "close"); // and don't read the rest
				return answer(413, { error: "Too large" });
			}
			const end = game && checkGame(game.plies);
			if (!game || !end || (game.kind == "review" && !archive.row(game.id))) { return answer(400, { error: "Not a game" }); }
			try {
				return answer(200, { id: archive.record(game, game.plies, end) });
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
	/** @type {Buffer[]} */
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) { return "too large"; }
		chunks.push(chunk);
	}
	let body;
	try {
		body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		return null;
	}
	const { id, writer, kind, level = null, color = null, plies } = body ?? {};
	const ok = UUID.test(id) && UUID.test(writer) && BROWSER_KINDS.includes(kind)
		&& (level === null || (typeof level == "string" && /^[\w-]{1,20}$/.test(level))) && [null, "w", "b"].includes(color);
	return ok ? { id, writer, kind, level, color, plies } : null;
}

export { gamesApi, GAMES_PATH };
