// Rated games through the real server (server/rooms.js): who may play them, what ends them, and what that does to the
// ratings. The limits are short here.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../../server/server.js";
import { LEVEL_INFO } from "../../src/client/level-info.js";
import { GameArchive } from "../../server/archive.js";
import { colorOfMove } from "../../server/rooms.js";
import { seededTurn } from "../../src/engine/ai/seeded.js";
import { Browser, SECRET } from "./account-client.js";
import { TestClient } from "./test-client.js";
import { exampleGame, moveFromLine } from "./helpers.js";

const LINES = exampleGame("06_checkmate.txt").lines;
const RATED = { type: "create", color: "w", hintLevel: "moves", rated: true };
const accounts = { secret: SECRET, dev: true };
/** @type {{ close: () => void }[]} */
const open = [];
let server, quick;

before(async () => {
	server = await startServer({ port: 0, accounts });
	quick = await startServer({ port: 0, accounts, awayMs: 150, turnMs: 400 });
});
after(async () => {
	for (const c of open) { c.close(); }
	await Promise.all([server.close(), quick.close()]);
});

let n = 0;
/** @param {any} [s] */
async function person(s = server) {
	const browser = await new Browser(s.port).signIn("person " + n++);
	const client = await browser.player("p" + n);
	open.push(client);
	return { browser, client };
}

// Two signed-in players in a rated game, the first `plies` of the example played
async function ratedGame(s = server, plies = 0) {
	const [w, b] = [await person(s), await person(s)];
	const { code, token, rated } = await w.client.request(RATED, "welcome");
	assert.equal(rated, true);
	const welcome = await b.client.request({ type: "join", code }, "welcome");
	const game = { w, b, code, token, welcome, play: async (from, to) => {
		for (let seq = from; seq < to; seq++) {
			game[colorOfMove(seq)].client.send({ type: "move", seq, move: moveFromLine(LINES[seq]) });
			await Promise.all([w, b].map(p => p.client.next("move", m => m.seq == seq)));
		}
	} };
	await game.play(0, plies);
	return game;
}
const movesOf = client => /** @type {import("../../src/shared/protocol.js").Move[]} */ (client.moves);
const rating = async p => { const u = await p.browser.user(); return [u.rating, u.ratedGames]; };

test("two players' ratings change when one is checkmated, once", async () => {
	const game = await ratedGame();
	const names = [(await game.w.browser.user()).name, (await game.b.browser.user()).name];
	assert.deepEqual([game.welcome.players.w, game.welcome.players.b], names.map(name => ({ name, rating: 1000 })));
	assert.ok(game.welcome.turnLeft > 14 * 60000 && game.welcome.turnLeft <= 15 * 60000);
	assert.equal((await game.w.client.next("players")).players.b.name, names[1]);
	await game.play(0, LINES.length);
	const winner = LINES.length % 2 == 0 ? "w" : "b"; // (an even number of plies: White's was the last)
	const loser = winner == "w" ? "b" : "w";
	const result = await game.b.client.next("result");
	assert.deepEqual([result.winner, result.reason], [winner, "checkmate"]);
	assert.deepEqual([result.ratings[winner].after, result.ratings[loser].after], [1020, 980]);
	game[loser].client.send({ type: "leave" }); // (over already: not another loss)
	await game[winner].client.next("ended");
	assert.deepEqual([await rating(game[winner]), await rating(game[loser])], [[1020, 1], [980, 1]]);
	const [mine] = (await game[winner].browser.get("games")).games;
	assert.deepEqual([mine.side, mine.opponent, mine.result, mine.rating], [winner, names[winner == "w" ? 1 : 0], "checkmate", { before: 1000, after: 1020 }]);
});

test("a rated game needs two people, both signed in", async () => {
	const guest = new TestClient(server.port, "guest");
	await guest.open();
	open.push(guest);
	assert.equal((await guest.request(RATED, "error")).code, "not_rated");
	const a = await person();
	const { code } = await a.client.request(RATED, "welcome");
	assert.equal((await guest.request({ type: "join", code }, "error")).code, "not_rated");
	const self = await a.browser.player("self");
	open.push(self);
	assert.match((await self.request({ type: "join", code }, "error")).message, /your own/);
	// Another page can't play as them
	const thief = new TestClient(server.port, "thief");
	const { default: WebSocket } = await import("ws");
	thief.connect = url => new WebSocket(url, { headers: { Origin: "https://evil.example", Cookie: a.browser.cookieHeader() } });
	await thief.open();
	open.push(thief);
	assert.equal((await thief.request(RATED, "error")).code, "not_rated");
	// Someone else can't take over the joiner's seat, as they could in another game
	const b = await person(), c = await person();
	await b.client.request({ type: "join", code }, "welcome");
	assert.equal((await c.client.request({ type: "join", code }, "error")).code, "full");
	const phone = await b.browser.player("phone");
	open.push(phone);
	assert.equal((await phone.request({ type: "join", code }, "welcome")).color, "b");
});

test("no rewinding, nor changing the hint level once both are there", async () => {
	const a = await person(), b = await person();
	const { code } = await a.client.request(RATED, "welcome");
	a.client.send({ type: "hintLevel", level: "none" });
	assert.equal((await a.client.next("hintLevelEnded")).result, "agreed");
	assert.equal((await b.client.request({ type: "join", code }, "welcome")).hintLevel, "none");
	b.client.send({ type: "move", seq: 0, move: moveFromLine(LINES[0]) });
	await a.client.next("move");
	assert.match((await a.client.request({ type: "hintLevel", level: "moves" }, "error")).message, /can't be changed/);
	assert.match((await a.client.request({ type: "rewind", keep: 0 }, "error")).message, /can't be rewound/);
});

test("leaving loses, once each side has moved; before that nothing counts", async () => {
	const early = await ratedGame(server, 2);
	early.b.client.send({ type: "leave" });
	assert.equal((await early.w.client.next("ended")).reason, "not_counted");
	assert.deepEqual(await rating(early.w), [1000, 0]);
	const game = await ratedGame(server, 3);
	game.w.client.send({ type: "leave" });
	const result = await game.b.client.next("result");
	assert.deepEqual([result.winner, result.reason], ["b", "left"]);
	assert.equal((await game.b.client.next("ended")).reason, "result");
	assert.deepEqual([await rating(game.w), await rating(game.b)], [[980, 1], [1020, 1]]);
	const [mine] = (await game.b.browser.get("games")).games;
	assert.deepEqual([mine.result, mine.winner], ["left", "b"]);
});

test("staying disconnected loses; coming back in time doesn't", async () => {
	const game = await ratedGame(quick, 3);
	game.w.client.kill();
	await game.b.client.next("opponent", m => m.status == "disconnected");
	const back = await game.w.browser.player("back");
	open.push(back);
	await back.request({ type: "resume", code: game.code, token: game.token }, "welcome");
	await game.play.call(null, 3, 3);
	back.kill();
	const result = await game.b.client.next("result");
	assert.deepEqual([result.winner, result.reason], ["b", "away"]);
});

test("taking too long over a turn loses, to the player who moved", async () => {
	const game = await ratedGame(quick, 3);
	const result = await game.w.client.next("result");
	assert.deepEqual([result.winner, result.reason], ["b", "time"]); // (White's turn)
	assert.deepEqual([await rating(game.w), await rating(game.b)], [[980, 1], [1020, 1]]);
});

test("deleting an account loses its game, and the opponent still gains", async () => {
	const game = await ratedGame(server, 4);
	await game.w.browser.post("delete");
	assert.equal((await game.b.client.next("result")).winner, "b");
	assert.equal((await rating(game.b))[0], 1020);
	assert.equal((await game.b.browser.get("games")).games[0].opponent, "");
});

test("the computer plays its side on the server, by the seed that is kept with the result", async () => {
	const a = await person();
	const welcome = await a.client.request({ ...RATED, level: "easy" }, "welcome");
	assert.deepEqual([welcome.bot, welcome.opponent, welcome.players.b], ["easy", "connected", { name: "Computer (Wigner)", rating: LEVEL_INFO.easy.elo }]);
	for (let seq = 0; seq < 8; seq++) { // (Black, the computer, has move 0)
		if (colorOfMove(seq) == "w") { a.client.send({ type: "move", seq, move: seededTurn(movesOf(a.client), "easy", "player", null) }); }
		assert.equal((await a.client.next("move", m => m.seq == seq)).color, colorOfMove(seq));
	}
	const second = await a.browser.player("second tab");
	open.push(second);
	assert.match((await second.request({ ...RATED, level: "easy" }, "error")).message, /already playing/);
	while (a.client.state.turnColor != "w") { await a.client.next("move"); }
	const seq = a.client.moves.length;
	a.client.send({ type: "move", seq, move: { resign: true } });
	const result = await a.client.next("result");
	assert.deepEqual([result.winner, result.reason, result.ratings.b], ["b", "resigned", { before: LEVEL_INFO.easy.elo, after: LEVEL_INFO.easy.elo }]);
	assert.ok(result.ratings.w.after < 961);
	const { bot } = server.archive.db.prepare("SELECT bot FROM rated_results WHERE game_id = ?").get(welcome.id);
	const { seed, engine } = JSON.parse(bot);
	assert.match(engine, /^[0-9a-f]{12}$/);
	for (let i = 0; i < seq; i += 2) { assert.deepEqual(a.client.moves[i], { resign: false, ...seededTurn(movesOf(a.client).slice(0, i), "easy", seed, null) }); }
	const [mine] = (await a.browser.get("games")).games;
	assert.deepEqual([mine.kind, mine.level, mine.side, mine.rating.before], ["computer", "easy", "w", 1000]);
	a.client.send({ type: "leave" });
	assert.ok(await a.client.request({ ...RATED, color: "b", level: "medium" }, "welcome")); // (over: another can start)
});

test("a level that isn't one, or an unrated game against the server's computer, is refused", async () => {
	const a = await person();
	for (const wrong of [{ level: "impossible" }, { level: "toString" }, { level: "easy", rated: false }, { rated: "yes" }]) {
		assert.equal((await a.client.request({ ...RATED, ...wrong }, "error")).code, "bad_request", JSON.stringify(wrong));
	}
});

test("rated games carry on after a restart; if neither player comes back, neither loses", async () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-rated-"));
	let s, archive;
	const start = async (options = {}) => {
		archive = new GameArchive(path.join(dir, "games.db"));
		s = await startServer({ port: 0, accounts, archive, ...options });
	};
	const stop = async () => { await s.close(); archive.close(); };
	try {
		await start();
		const game = await ratedGame(s, 4);
		const alone = await person(s);
		const against = await alone.client.request({ ...RATED, level: "easy" }, "welcome");
		await alone.client.next("move");
		alone.client.send({ type: "move", seq: 1, move: moveFromLine(LINES[1]) });
		await alone.client.next("move", m => m.seq == 1);
		await stop(); // (perhaps before the computer has answered)

		await start();
		alone.browser.origin = "http://localhost:" + s.port;
		const back = await alone.browser.player("back");
		open.push(back);
		await back.request({ type: "resume", code: against.code, token: against.token }, "welcome");
		while (back.moves.length < 3) { await back.next("move"); }
		back.send({ type: "leave" });
		await stop();

		await start({ awayMs: 100 });
		for (let i = 0; i < 200 && s.gameServer.rooms.size > 0; i++) { await new Promise(r => setTimeout(r, 10)); }
		assert.equal(s.gameServer.rooms.size, 0);
		game.w.browser.origin = "http://localhost:" + s.port;
		assert.deepEqual(await rating(game.w), [1000, 0]);
		alone.browser.origin = game.w.browser.origin;
		assert.equal((await rating(alone))[1], 1); // (they left theirs)
	} finally {
		await stop().catch(() => {});
		rmSync(dir, { recursive: true, force: true });
	}
});
