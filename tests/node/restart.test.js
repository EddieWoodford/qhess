// Games being played carry on after the server restarts (server/store.js SqliteGameStore, rooms.js restore)

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../../server/server.js";
import { GameArchive } from "../../server/archive.js";
import { SqliteGameStore } from "../../server/store.js";
import { colorOfMove } from "../../server/rooms.js";
import { TestClient } from "./test-client.js";
import { exampleGame, moveFromLine } from "./helpers.js";

const LINES = exampleGame("06_checkmate.txt").lines;

test("a game goes on after the server restarts, and a finished one is forgotten", async () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-restart-"));
	const start = async options => {
		const archive = new GameArchive(path.join(dir, "games.db"));
		const server = await startServer({ port: 0, archive, ...options });
		return { port: server.port, archive, store: new SqliteGameStore(archive), stop: async () => { await server.close(); archive.close(); } };
	};
	const join = async (port, message) => {
		const client = new TestClient(port, message.type);
		await client.open();
		return { client, welcome: await client.request(message, "welcome") };
	};
	const play = async (players, from, to) => {
		for (let seq = from; seq < to; seq++) {
			players[colorOfMove(seq)].send({ type: "move", seq, move: moveFromLine(LINES[seq]) });
			await Promise.all([players.w, players.b].map(p => p.next("move", m => m.seq == seq)));
		}
	};
	let server;
	try {
		server = await start();
		const w = await join(server.port, { type: "create", color: "w", hintLevel: "moves" });
		const b = await join(server.port, { type: "join", code: w.welcome.code });
		await play({ w: w.client, b: b.client }, 0, 5);
		await server.stop();
		await w.client.waitClosed();

		server = await start();
		const resume = ({ code, token }) => join(server.port, { type: "resume", code, token });
		const w2 = await resume(w.welcome), b2 = await resume(b.welcome);
		assert.deepEqual([w2.welcome.id, w2.welcome.hintLevel, w2.welcome.moves.length, w2.client.hash()], [w.welcome.id, "moves", 5, w.client.hash()]);
		await play({ w: w2.client, b: b2.client }, 5, LINES.length);
		assert.equal(server.archive.list().length, 1); // (still the same game)
		assert.equal(server.archive.list()[0].result, "checkmate");
		w2.client.send({ type: "leave" });
		await b2.client.next("ended");
		await server.stop();

		// One nobody comes back to closes, as does one whose moves the engine no longer allows
		server = await start();
		const { welcome: { code } } = await join(server.port, { type: "create", color: "b", hintLevel: "moves" });
		await server.store.save({ ...await server.store.get(code), code: "BROKEN-11", moves: ["0b.", "1w. e2e8"].map(moveFromLine) });
		await server.stop();
		server = await start({ emptyRoomMs: 500 });
		assert.deepEqual((await server.store.all()).map(g => g.code), [code]);
		for (let i = 0; i < 200 && (await server.store.all()).length > 0; i++) { await new Promise(r => setTimeout(r, 10)); }
		assert.deepEqual(await server.store.all(), []);
		await server.stop();
	} finally {
		await server.stop().catch(() => {}); // (if it failed part-way: the file must be closed to be deleted)
		rmSync(dir, { recursive: true, force: true });
	}
});
