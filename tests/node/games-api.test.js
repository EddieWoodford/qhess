// The saved games through the real server: online games kept as they are played, games sent by browsers, and who may
// read them (server/games-api.js, rooms.js keep)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { startServer } from "../../server/server.js";
import { colorOfMove } from "../../server/rooms.js";
import { TestClient } from "./test-client.js";
import { exampleGame, moveFromLine } from "./helpers.js";

const PASSWORD = "pässword 1";
const LINES = exampleGame("06_checkmate.txt").lines;
let server, open; // with and without a password

before(async () => {
	server = await startServer({ port: 0, host: "127.0.0.1", adminPassword: PASSWORD });
	open = await startServer({ port: 0, host: "127.0.0.1" });
});
after(async () => {
	await server.close();
	await open.close();
});

const url = (s, path = "") => "http://127.0.0.1:" + s.port + "/games" + path;
const read = (path = "", password = PASSWORD) => fetch(url(server, path), { headers: { Authorization: "Bearer " + encodeURIComponent(password) } });
const list = async () => (await (await read()).json()).games;
const post = (game, s = server) => fetch(url(s), { method: "POST", body: JSON.stringify(game) });
const newGame = (plies, extra = {}) => ({ id: randomUUID(), writer: randomUUID(), kind: "single", plies, ...extra });

test("an online game is kept as it is played, and a rewind's new move makes a branch", async () => {
	const w = new TestClient(server.port, "w"), b = new TestClient(server.port, "b");
	await Promise.all([w.open(), b.open()]);
	try {
		const { code, id } = await w.request({ type: "create", color: "w" }, "welcome");
		await b.request({ type: "join", code }, "welcome");
		const play = async (seq, move) => {
			(colorOfMove(seq) == "w" ? w : b).send({ type: "move", seq, move });
			await Promise.all([w, b].map(p => p.next("move", m => m.seq == seq)));
		};
		const online = async () => (await list()).filter(g => g.kind == "online");
		await play(0, moveFromLine(LINES[0]));
		assert.equal((await online()).length, 0);
		for (let i = 1; i < 5; i++) { await play(i, moveFromLine(LINES[i])); }
		const [game] = await online();
		assert.deepEqual([game.id, game.code, game.plyCount, game.result], [id, code, 5, null]);

		w.send({ type: "rewind", keep: 3 });
		await b.next("rewind");
		b.send({ type: "rewindAnswer", agree: true });
		await Promise.all([w, b].map(p => p.next("rewindEnded")));
		assert.equal((await online()).length, 1);
		await play(3, moveFromLine("2w. resigns"));
		const games = await online();
		assert.equal(games.length, 2);
		assert.deepEqual([games[1].parent, games[1].forkPly, games[1].result, games[1].winner], [game.id, 3, "resigned", "b"]);
		const original = await (await read("/" + game.id)).json();
		assert.deepEqual(original.plies, LINES.slice(0, 5));
		w.send({ type: "leave" });
		await b.next("ended");
		assert.equal((await online()).length, 2);
	} finally {
		w.close();
		b.close();
	}
});

test("a browser's game is kept, once however often it is sent, and can be reviewed into a branch", async () => {
	const game = newGame(LINES, { kind: "computer", level: "hard-3k", color: "b" });
	for (const n of [4, LINES.length, LINES.length]) {
		const res = await post({ ...game, plies: LINES.slice(0, n) });
		assert.equal(res.headers.get("access-control-allow-origin"), "*");
		assert.deepEqual(await res.json(), { id: game.id });
	}
	const saved = await (await read("/" + game.id)).json();
	assert.deepEqual([saved.kind, saved.level, saved.color, saved.result], ["computer", "hard-3k", "b", "checkmate"]);
	const { id } = await (await post({ id: game.id, writer: randomUUID(), kind: "review", plies: [...LINES.slice(0, 5), "3w. resigns"] })).json();
	assert.notEqual(id, game.id);
	assert.equal((await list()).find(g => g.id == id).parent, game.id);
});

test("what isn't a game is refused", async () => {
	const before = (await list()).length;
	const bad = [null, {}, newGame(["0b.", "1w. e2e7"]), newGame("0b."), { ...newGame(LINES), id: "x" }, { ...newGame(LINES), writer: "online" },
		{ ...newGame(LINES), kind: "online" }, { ...newGame(LINES), level: "<b>" }, { ...newGame(LINES), color: "red" },
		{ ...newGame(LINES), kind: "review" }]; // (a review of no game)
	for (const game of bad) { assert.equal((await post(game)).status, 400, JSON.stringify(game)?.slice(0, 80)); }
	assert.equal((await fetch(url(server), { method: "DELETE" })).status, 405);
	assert.equal((await list()).length, before);
});

test("a game opens for anyone with its id, saying nothing that would let them change it", async () => {
	const game = newGame(LINES);
	await post(game);
	const res = await fetch(url(server, "/" + game.id));
	assert.equal(res.status, 200);
	const text = await res.text();
	assert.deepEqual(JSON.parse(text).plies, LINES);
	assert.ok(!text.includes(game.writer));
});

test("the list needs the password; without one set, this computer", async () => {
	assert.equal((await fetch(url(server))).status, 401);
	assert.equal((await fetch(url(server, "/x"))).status, 404);
	assert.equal((await fetch(url(open))).status, 200);
	assert.equal((await fetch(url(open), { headers: { "X-Forwarded-For": "1.2.3.4" } })).status, 403);
	assert.equal((await fetch(url(open), { headers: { Origin: "https://example.com" } })).status, 403);
	const spoofed = await new Promise((resolve, reject) => {
		http.get(url(open), { headers: { Host: "example.com" } }, res => { res.resume(); resolve(res.statusCode); }).on("error", reject);
	});
	assert.equal(spoofed, 403);
	const preflight = await fetch(url(server), { method: "OPTIONS" });
	assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /Authorization/);
	for (let i = 0; i < 10; i++) { assert.equal((await read("", "wrong" + i)).status, 401); }
	assert.equal((await read()).status, 429); // even the right one, for a minute
});
