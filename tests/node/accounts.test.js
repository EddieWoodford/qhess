// Signing in, and what is kept about players (server/accounts.js, users.js), through the real server with the pretend
// sign-in

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { startServer } from "../../server/server.js";
import { accountsConfig } from "../../server/accounts.js";
import { EmailCodes, cleanEmail } from "../../server/email-codes.js";
import { GameArchive } from "../../server/archive.js";
import { UserStore, SESSION_MS } from "../../server/users.js";
import { Browser, SECRET } from "./account-client.js";
import { exampleGame } from "./helpers.js";

const LINES = exampleGame("06_checkmate.txt").lines;
let server;
before(async () => { server = await startServer({ port: 0, accounts: { secret: SECRET, dev: true } }); });
after(async () => { await server.close(); });
const browser = () => new Browser(server.port);

test("without the settings, nobody can sign in and nothing says otherwise", async () => {
	assert.equal(accountsConfig({}), null);
	assert.equal(accountsConfig({ QHESS_ID_SECRET: "short" }), null);
	assert.equal(accountsConfig({ QHESS_ID_SECRET: SECRET })?.dev, false);
	const plain = await startServer({ port: 0 });
	try {
		const b = new Browser(plain.port);
		assert.deepEqual(await b.get(), { services: [], user: null });
		await b.post("dev", { as: "alice" });
		assert.deepEqual(await b.get(), { services: [], user: null });
	} finally {
		await plain.close();
	}
});

test("signing in makes a player with a made-up name, who is the same one next time, anywhere", async () => {
	const a = browser();
	assert.deepEqual(await a.get(), { services: ["dev"], user: null });
	await a.signIn("alice");
	const user = await a.user();
	assert.match(user.name, /^[A-Z][a-z]+ [A-Z][a-z]+ \d\d$/);
	assert.deepEqual([user.rating, user.ratedGames, user.services], [1000, 0, ["dev"]]);
	assert.equal((await (await browser().signIn("Alice ")).user()).name, user.name);
	assert.notEqual((await (await browser().signIn("bob")).user()).name, user.name);
	await a.post("signout");
	assert.equal(await a.user(), null);
});

test("a name can be changed, a few times a day, to one nobody has", async () => {
	const a = await browser().signIn("renamer"), b = await browser().signIn("other");
	assert.equal((await a.post("name", { name: "Quiet Queen" })).status, 200);
	assert.equal((await a.user()).name, "Quiet Queen");
	const taken = await b.post("name", { name: "quiet-queen" });
	assert.deepEqual([taken.status, await taken.json()], [400, { error: "Someone else has that name" }]);
	assert.equal((await a.post("name", { name: "x" })).status, 400);
	assert.equal((await a.post("name", { name: "quiet queen" })).status, 200); // (its own)
	assert.equal((await a.post("name", { name: "Third One" })).status, 200);
	assert.match((await (await a.post("name", { name: "Fourth One" })).json()).error, /3 times today/);
	assert.equal((await browser().post("name", { name: "Nobody" })).status, 401);
});

test("another page can't use the cookie", async () => {
	const a = await browser().signIn("careful");
	for (const headers of [{ Origin: "https://evil.example" }, { Origin: "null" }]) {
		assert.equal((await a.post("name", { name: "Pwned" }, headers)).status, 403);
		const res = await a.fetch("/api/account", { headers });
		assert.equal((await res.json()).user, null);
		assert.equal(res.headers.get("access-control-allow-credentials"), null);
	}
	const res = await a.fetch("/api/account", { headers: { Origin: a.origin } });
	assert.deepEqual([res.headers.get("access-control-allow-origin"), res.headers.get("access-control-allow-credentials")], [a.origin, "true"]);
});

test("on the hosted server the cookie is locked down, only the page's address may use it, and there's no pretend sign-in", async () => {
	const hosted = await startServer({ port: 0, accounts: { secret: SECRET, serverUrl: "https://api.qhess.example", pageUrl: "https://qhess.example" } });
	try {
		const b = new Browser(hosted.port);
		b.origin = "http://localhost:" + hosted.port;
		assert.deepEqual((await b.get()).services, []);
		assert.equal((await b.post("dev", { as: "alice" }, { Origin: "https://qhess.example" })).status, 401);
		assert.equal((await b.post("dev", { as: "alice" })).status, 403);
		const user = hosted.accounts.users.signIn("key", "google");
		b.cookies.set("__Host-qhess", hosted.accounts.users.startSession(user.id));
		const res = await b.post("signout", {}, { Origin: "https://qhess.example" });
		assert.match(res.headers.getSetCookie()[0], /^__Host-qhess=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);
	} finally {
		await hosted.close();
	}
});

test("the pretend sign-in is only for a localhost address", () => {
	const isLocal = (host, remoteAddress = "127.0.0.1") => server.accounts.isLocal({ headers: { host }, socket: { remoteAddress } });
	assert.ok(isLocal("localhost:8000") && isLocal("127.0.0.1:8000"));
	assert.ok(!isLocal("192.168.1.20:8000") && !isLocal("evil.example") && !isLocal("localhost:8000", "192.168.1.30"));
});

test("a second way to sign in can be added, but not another player's", async () => {
	const a = await browser().signIn("first way");
	const { name } = await a.user();
	assert.equal((await a.post("dev", { as: "second way", link: true })).status, 200);
	assert.equal((await (await browser().signIn("second way")).user()).name, name);
	await browser().signIn("somebody");
	assert.equal((await a.post("dev", { as: "somebody", link: true })).status, 409);
	assert.equal((await a.user()).name, name);
});

test("a signed-in player's games are theirs, and the public list doesn't say so", async () => {
	const a = await browser().signIn("player");
	const send = (extra, origin = a.origin) => a.fetch("/api/games", { method: "POST", headers: { Origin: origin },
		body: JSON.stringify({ id: randomUUID(), writer: randomUUID(), kind: "single", plies: LINES, ...extra }) });
	await send({});
	await send({ kind: "computer", level: "medium", color: "b" });
	await send({}, "https://evil.example"); // (kept, but nobody's)
	const { games } = await a.get("games");
	assert.deepEqual(games.map(g => [g.kind, g.side, g.opponent, g.level]), [["computer", "b", null, "medium"], ["single", null, null, null]]);
	const all = await (await fetch(a.origin + "/api/games")).text();
	assert.equal(JSON.parse(all).games.length, 3);
	const id = server.accounts.users.byIdentity(server.accounts.identityKey("dev", "player")).id;
	assert.ok(!all.includes(id) && !all.includes("user"));
	assert.equal((await browser().fetch("/api/account/games")).status, 401);
});

test("deleting an account leaves nothing of it in the database's files, and its games without a player", async () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-accounts-"));
	try {
		const file = path.join(dir, "games.db");
		const archive = new GameArchive(file);
		const own = await startServer({ port: 0, archive, accounts: { secret: SECRET, dev: true } });
		const a = new Browser(own.port), other = new Browser(own.port);
		await a.signIn("goner");
		await other.signIn("stayer");
		await a.post("name", { name: "Memorable Name" });
		await a.fetch("/api/games", { method: "POST", body: JSON.stringify({ id: randomUUID(), writer: randomUUID(), kind: "single", plies: LINES }) });
		const key = own.accounts.identityKey("dev", "goner");
		const id = own.accounts.users.byIdentity(key).id;
		const inFiles = text => ["", "-wal"].some(end => existsSync(file + end) && readFileSync(file + end).includes(text));
		assert.ok([key, id, "Memorable Name"].every(inFiles) && !inFiles("goner"));

		assert.equal((await a.post("delete")).status, 200);
		assert.equal(await a.user(), null);
		assert.ok(![key, id, "Memorable Name"].some(inFiles));
		assert.equal(archive.list().length, 1);
		assert.ok(await other.user());
		const { name } = await (await a.signIn("goner")).user();
		assert.notEqual(name, "Memorable Name");
		assert.deepEqual((await a.get("games")).games, []);
		await own.close();
		archive.close();
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("signing in by email: with the code sent, in the browser that asked, and the address isn't kept", async () => {
	/** @type {{ to: string, subject: string, text: string }[]} */
	const sent = [];
	const s = await startServer({ port: 0, accounts: { secret: SECRET, dev: true, sendEmail: async m => { sent.push(m); } } });
	try {
		const code = () => /** @type {RegExpExecArray} */ (/\d{6}/.exec(/** @type {any} */ (sent.at(-1)).text))[0];
		const a = new Browser(s.port), other = new Browser(s.port);
		assert.deepEqual((await a.get()).services, ["email", "dev"]);
		assert.equal((await a.post("email/send", { email: "not an address" })).status, 400);
		assert.equal((await a.post("email/send", { email: " Someone@Example.com " })).status, 200);
		assert.equal(sent[0].to, "someone@example.com");
		assert.equal((await other.post("email/check", { code: code() })).status, 400); // (another browser)
		assert.equal((await a.post("email/check", { code: "x" })).status, 400);
		const used = code();
		assert.equal((await a.post("email/check", { code: used.slice(0, 3) + " " + used.slice(3) })).status, 200);
		const { name, services } = await a.user();
		assert.deepEqual(services, ["email"]);
		assert.equal((await a.post("email/check", { code: used })).status, 400); // (only once)
		await other.signIn("dev person");
		await other.post("email/send", { email: "someone@example.com" });
		assert.equal((await other.post("email/check", { code: code(), link: true })).status, 409);
		await other.post("email/send", { email: "second@example.com" });
		assert.equal((await other.post("email/check", { code: code(), link: true })).status, 200);
		assert.deepEqual((await other.user()).services.sort(), ["dev", "email"]);
		await a.post("signout");
		await a.post("email/send", { email: "SOMEONE@example.com" });
		await a.post("email/check", { code: code() });
		assert.equal((await a.user()).name, name);
		const tables = s.archive.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(t => t.name);
		const kept = JSON.stringify(tables.map(t => s.archive.db.prepare("SELECT * FROM " + t).all())) + JSON.stringify([...s.accounts.emailCodes.attempts]);
		assert.ok(kept.includes("email") && !/example\.com/i.test(kept));
	} finally {
		await s.close();
	}
});

test("email codes run out, after a few wrong tries or ten minutes, and only so many are sent", async () => {
	let time = 1e12, code = "", works = true;
	const codes = new EmailCodes(async ({ text }) => {
		if (!works) { throw new Error(); }
		code = /** @type {RegExpExecArray} */ (/\d{6}/.exec(text))[0];
	}, () => time);
	const start = async (key = "k", place = "p") => (await codes.start("a@b.cc", key, place)).attempt ?? null;
	const wrong = () => code == "000000" ? "000001" : "000000";
	let attempt = await start();
	for (let i = 0; i < 5; i++) { assert.ok(codes.finish(attempt, wrong()).error); }
	assert.ok(codes.finish(attempt, code).error);
	attempt = await start();
	time += 10 * 60 * 1000 + 1;
	assert.ok(codes.finish(attempt, code).error);
	attempt = await start();
	assert.deepEqual(codes.finish(attempt, code), { key: "k" });
	assert.ok(await start());
	assert.equal(await start(), null); // (the fifth to that address in the hour)
	for (let i = 0; i < 11; i++) { assert.ok(await start("other" + i)); }
	assert.equal(await start("one more"), null); // (too many from there)
	assert.ok(await start("one more", "elsewhere"));
	time += 61 * 60 * 1000;
	assert.ok(await start());
	works = false;
	assert.match((await codes.start("a@b.cc", "z", "z")).error ?? "", /couldn't be sent/);
	assert.deepEqual(["A@B.co", "a b@c.co", "a@b", "a@b.co,c@d.co", null].map(cleanEmail), ["a@b.co", null, null, null, null]);
});

test("a session lasts 90 days from when it was last used", () => {
	let time = 1e12;
	const archive = new GameArchive(":memory:", () => time);
	const users = new UserStore(archive);
	const user = users.signIn("key", "google");
	const token = users.startSession(user.id);
	assert.equal(users.extendSession(token), false); // (just made)
	time += SESSION_MS - 1000;
	assert.equal(users.extendSession(token), true);
	time += SESSION_MS - 1000;
	assert.equal(users.bySession(token)?.id, user.id);
	time += 2000;
	assert.equal(users.bySession(token), null);
	archive.close();
});

test("games saved before there were accounts are still there", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-old-"));
	try {
		const file = path.join(dir, "games.db");
		const old = new DatabaseSync(file);
		old.exec(`CREATE TABLE games (id TEXT PRIMARY KEY, root_id TEXT NOT NULL, parent_id TEXT, fork_ply INTEGER NOT NULL,
			kind TEXT NOT NULL, writer TEXT NOT NULL, level TEXT, color TEXT, code TEXT, hint_level TEXT, started_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL, plies TEXT NOT NULL, ply_count INTEGER NOT NULL, result TEXT, winner TEXT) STRICT;
			INSERT INTO games VALUES ('a', 'a', NULL, 0, 'single', 'w', NULL, NULL, NULL, NULL, 1, 1, '0b.', 1, NULL, NULL)`);
		old.close();
		for (let i = 0; i < 2; i++) { // (and opening it again changes nothing)
			const archive = new GameArchive(file);
			assert.deepEqual([archive.list().length, archive.row("a")?.white_user], [1, null]);
			archive.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
