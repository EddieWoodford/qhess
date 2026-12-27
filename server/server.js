// The Qhess server: serves the game's files, and runs multiplayer games over a websocket at /ws.
//
//   npm start                      (or double-click start.bat)
//   node server/server.js --port 8000 --no-browser --open tests/test.html
//
// Environment: PORT (the first port to try, as hosts such as Railway set it), QHESS_NO_BROWSER=1 (as --no-browser,
// for a container), QHESS_DB (where every game played is kept: archive.js; default data/games.db),
// QHESS_LAN_ADDRESS (see lanAddresses), those for signing in (accounts.js accountsConfig), QHESS_RESTARTABLE=1 (set by start.bat, which starts it
// again on exit code RESTART_EXIT_CODE: the 'r' key, and the pages' live reload).
//
// It listens on every network interface, so a friend on the same network can open the address it prints.
// Single player needs nothing from the server beyond the files.

import http from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { exec } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { GameServer } from "./rooms.js";
import { GameArchive, openArchive } from "./archive.js";
import { SqliteGameStore } from "./store.js";
import { gamesApi, GAMES_PATH } from "./games-api.js";
import { Ratings } from "./ratings.js";
import { Bots, engineVersion } from "./bots.js";
import { Accounts, accountsConfig, ACCOUNT_PATH, NO_ACCOUNTS } from "./accounts.js";
import { isFromThisComputer } from "./http.js";
import { SOCKET_PATH } from "../src/shared/protocol.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".txt": "text/plain; charset=utf-8",
	".md": "text/plain; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
};

// What a browser may fetch: the page, and the folders it (and the browser test page) loads from. Everything else,
// such as the server's own code, .git and node_modules, is refused. A path must start with one of these exactly as
// written: on Windows other spellings reach the same file (".GIT", or the short name "GIT~1"), so a list of what
// to hide can't be relied on.
const PUBLIC = ["index.html", "style.css", "arrows.css", "favicon.svg", "games", "privacy", "src", "tests", "example_games", "themes", "tools"];

// The only file a browser may write: the test page's "Record new snapshots" saves it. Only from this computer
// (the server is open to the whole network), only JSON, and only up to this size.
const WRITABLE = "tests/snapshots.json";
const MAX_WRITE_BYTES = 1024 * 1024;

// How often to check each websocket is still alive (a dead one is dropped, and its seat kept for a reconnect)
const HEARTBEAT_MS = 15000;

// The exit codes that ask start.bat to start the server again (the 'r' key, in main): with a page open on this
// computer, which reloads itself, or with none, so that start.bat has the new server open one
const RESTART_EXIT_CODE = 75;
const RESTART_AND_OPEN_EXIT_CODE = 76;

// The pages' live reload (src/client/server-address.js reloadOnServerRestart): an event stream that sends this
// server's start time once. A page reloads when, after the connection drops, the server it reconnects to sends
// another. Only with options.liveReload (start.bat); otherwise 204, which tells the page to stop asking.
const SERVER_START_PATH = "server-start";
const SERVER_START = String(Date.now());

// openPages: the streams open to pages on this computer, kept up to date here
function serveServerStart(req, res, liveReload, openPages) {
	if (!liveReload) {
		res.writeHead(204, { "Cache-Control": "no-store" });
		return res.end();
	}
	res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
	if (req.socket.remoteAddress == req.socket.localAddress) { // (by localhost or its network address)
		openPages.add(res);
		res.on("close", () => openPages.delete(res));
	}
	// Kept open until the server stops (close() ends it); the page then tries again every 0.5 s
	res.write("retry: 500\ndata: " + SERVER_START + "\n\n");
}

function sendText(res, status, text) {
	res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
	res.end(text);
}

async function serveFile(req, res, liveReload, openPages) {
	let rel;
	try {
		rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
	} catch {
		return sendText(res, 400, "Bad request");
	}
	// This computer's address on the network, for the page's join links (src/client/join-link.js)
	if (rel == "network-address") {
		res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
		return res.end(JSON.stringify({ addresses: lanAddresses() }));
	}
	if (rel == SERVER_START_PATH) {
		return serveServerStart(req, res, liveReload, openPages);
	}
	if (rel == "games" || rel == "privacy") { // (the page's own links need the slash)
		res.writeHead(302, { Location: "/" + rel + "/" });
		return res.end();
	}
	if (rel == "" || rel.endsWith("/")) { rel += "index.html"; }
	const full = path.resolve(ROOT, rel);
	const relToRoot = path.relative(ROOT, full);
	if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot) || !PUBLIC.includes(relToRoot.split(path.sep)[0])) {
		return sendText(res, 403, "Forbidden");
	}
	if (req.method == "PUT") {
		return writeSnapshots(req, res, relToRoot.split(path.sep).join("/"), full);
	}
	if (req.method != "GET" && req.method != "HEAD") {
		return sendText(res, 405, "Method not allowed");
	}
	try {
		const body = await readFile(full);
		res.writeHead(200, {
			"Content-Type": MIME[path.extname(full).toLowerCase()] ?? "application/octet-stream",
			"Cache-Control": "no-store", // so edits show up on a normal refresh
		});
		res.end(req.method == "HEAD" ? undefined : body);
	} catch {
		sendText(res, 404, "Not found: " + rel);
	}
}

// A PUT of the one writable file (see WRITABLE)
async function writeSnapshots(req, res, rel, full) {
	if (rel != WRITABLE) {
		return sendText(res, 403, "Only " + WRITABLE + " can be written");
	}
	if (!isFromThisComputer(req)) {
		return sendText(res, 403, WRITABLE + " can only be written from this computer");
	}
	// The body is exactly Content-Length bytes (Node holds the client to it), so checking it caps the upload
	const length = Number(req.headers["content-length"]);
	if (!Number.isInteger(length)) {
		return sendText(res, 411, "Content-Length needed");
	}
	if (length > MAX_WRITE_BYTES) {
		res.setHeader("Connection", "close"); // and don't read the rest
		return sendText(res, 413, "Too large");
	}
	const chunks = [];
	for await (const chunk of req) { chunks.push(chunk); }
	const body = Buffer.concat(chunks);
	try {
		JSON.parse(body.toString("utf8"));
	} catch {
		return sendText(res, 400, WRITABLE + " must be JSON");
	}
	await writeFile(full, body);
	return sendText(res, 200, "Saved");
}

// Start the server. Returns { port, gameServer, archive, hasOpenPage(), close() } once it's listening.
// hasOpenPage: is a page open in a browser on this computer? (only known with liveReload)
// options: port (0 = any free port), host, log, liveReload (see SERVER_START), archive (archive.js; default: one in
// memory), accounts (accounts.js AccountsConfig; default: nobody can sign in), and anything GameServer takes (store,
// emptyRoomMs, ...)
async function startServer(options = {}) {
	const log = options.log ?? (() => {});
	const archive = options.archive ?? new GameArchive();
	const accounts = options.accounts ? new Accounts({ archive, config: options.accounts, log,
		beforeDelete: userId => gameServer.forgetUser(userId) }) : null;
	const bots = accounts ? new Bots() : null;
	// (rated games need players who sign in)
	const rated = accounts ? { users: accounts.users, ratings: new Ratings(accounts.users), bots, engine: engineVersion() } : {};
	const gameServer = new GameServer({ store: new SqliteGameStore(archive), ...rated, ...options, archive, log });
	await gameServer.restore();
	const games = gamesApi({ archive, accounts, log });
	const account = async (req, res) => {
		if (accounts) { return accounts.handle(req, res); }
		res.writeHead(200, { "Content-Type": MIME[".json"], "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
		res.end(JSON.stringify(NO_ACCOUNTS));
	};
	const openPages = new Set();
	const httpServer = http.createServer((req, res) => {
		const isAt = base => req.url == base || req.url?.startsWith(base + "/") || req.url?.startsWith(base + "?");
		(isAt(GAMES_PATH) ? games(req, res) : isAt(ACCOUNT_PATH) ? account(req, res) : serveFile(req, res, !!options.liveReload, openPages)).catch(err => {
			log("Error serving " + req.url + ": " + err);
			if (!res.headersSent) { sendText(res, 500, "Server error"); }
		});
	});

	const wss = new WebSocketServer({ server: httpServer, path: SOCKET_PATH, maxPayload: 64 * 1024 });
	// The sockets that have answered since the last heartbeat (below)
	const alive = new WeakSet();
	// The websocket server repeats the HTTP server's errors (such as a port that can't be used); those are
	// handled where the HTTP server starts listening, below
	wss.on("error", () => {});
	wss.on("connection", (ws, req) => {
		const conn = {
			send(message) {
				if (ws.readyState == ws.OPEN) { ws.send(JSON.stringify(message)); }
			},
			close() {
				ws.close(4000, "replaced");
			},
			user: () => accounts?.userOf(req) ?? null,
		};
		alive.add(ws);
		ws.on("pong", () => { alive.add(ws); });
		ws.on("message", (data, isBinary) => {
			alive.add(ws);
			gameServer.handle(conn, isBinary ? "" : data.toString());
		});
		ws.on("close", () => gameServer.disconnect(conn));
		ws.on("error", () => {});
	});

	// Drop connections that have stopped answering (a laptop lid closed, a network gone)
	const heartbeat = setInterval(() => {
		for (const ws of wss.clients) {
			if (!alive.has(ws)) {
				ws.terminate();
				continue;
			}
			alive.delete(ws);
			ws.ping();
		}
	}, options.heartbeatMs ?? HEARTBEAT_MS);

	return new Promise((resolve, reject) => {
		httpServer.once("error", err => {
			// Couldn't start (e.g. the port is taken): tidy up so another port can be tried
			clearInterval(heartbeat);
			gameServer.close();
			bots?.close();
			wss.close();
			reject(err);
		});
		httpServer.listen(options.port ?? 8000, options.host, () => {
			resolve({
				port: /** @type {import("node:net").AddressInfo} */ (httpServer.address()).port,
				gameServer,
				archive,
				accounts,
				hasOpenPage: () => openPages.size > 0,
				close() {
					clearInterval(heartbeat);
					gameServer.close();
					bots?.close();
					for (const ws of wss.clients) { ws.terminate(); }
					wss.close();
					const closed = new Promise(done => httpServer.close(() => done(undefined)));
					httpServer.closeAllConnections(); // the live reload streams stay open otherwise
					return closed;
				},
			});
		});
	});
}

// Start the server on the first port from firstPort that can be used. A port is skipped if another program
// has it (EADDRINUSE) or the system won't allow it (EACCES: Windows reserves some ports, often including 8000).
// onSkip(port) is called for each port skipped.
/** @param {number} firstPort @param {object} [options] @param {(port: number) => void} [onSkip] */
async function startOnFreePort(firstPort, options = {}, onSkip = () => {}, tries = 20) {
	for (let port = firstPort; port < firstPort + tries; port++) {
		try {
			return await startServer({ ...options, port });
		} catch (/** @type {any} */ err) {
			if (err.code != "EADDRINUSE" && err.code != "EACCES") { throw err; }
			onSkip(port);
		}
	}
	throw new Error("No usable port between " + firstPort + " and " + (firstPort + tries - 1));
}

// The addresses another computer on this network could use to reach this one. In a container the network cards
// are the container's own, so QHESS_LAN_ADDRESS (e.g. "192.168.1.20", or several split by commas) gives the host's.
function lanAddresses() {
	const given = process.env.QHESS_LAN_ADDRESS?.split(",").map(a => a.trim()).filter(a => a);
	if (given?.length) { return given; }
	return Object.values(networkInterfaces()).flat()
		.filter(a => a !== undefined && a.family == "IPv4" && !a.internal)
		.map(a => /** @type {import("node:os").NetworkInterfaceInfo} */ (a).address);
}

async function main() {
	const args = process.argv.slice(2);
	const arg = name => {
		const i = args.indexOf(name);
		return i > -1 ? args[i + 1] : undefined;
	};
	const firstPort = Number(arg("--port") ?? process.env.PORT ?? 8000);
	const log = text => console.log(new Date().toLocaleTimeString() + "  " + text);
	// Run by start.bat in a window someone can type in: the 'r' key restarts it, and open pages
	// reload then (or a new one opens, if there are none)
	const restartable = !!process.env.QHESS_RESTARTABLE && !!process.stdin.isTTY;

	let server;
	try {
		const archive = openArchive(process.env.QHESS_DB || path.join(ROOT, "data", "games.db"), log);
		let accounts = accountsConfig(process.env, log);
		if (accounts && !accounts.dev && !archive.persistent) {
			log("Signing in is off: there's no database file, so the accounts would be lost");
			accounts = null;
		}
		server = await startOnFreePort(firstPort, { log, liveReload: restartable, archive, accounts }, port => {
			console.log("Port " + port + " is in use or reserved by Windows; trying " + (port + 1));
		});
	} catch (/** @type {any} */ err) {
		console.error(err.message);
		process.exit(1);
	}
	const url = "http://localhost:" + server.port + "/";
	console.log("Qhess server running.");
	console.log("  On this computer:   " + url + "   (tests: " + url + "tests/test.html)");
	for (const address of lanAddresses()) {
		console.log("  On your network:    http://" + address + ":" + server.port + "/");
	}
	console.log("  Games played:       " + url + "games/");
	console.log("Press " + (restartable ? "r to restart and refresh the browser, " : "") + "Ctrl+C to stop. Multiplayer games in progress"
		+ " carry on when it starts again.");

	let stopping = false;
	const stop = async (why, code = 0) => {
		if (stopping) { return; }
		stopping = true;
		console.log(why);
		await server.close();
		server.archive.close();
		process.exit(code);
	};
	// Stop cleanly when asked (docker stop and Railway send SIGTERM; as a container's first process, Node would
	// otherwise ignore it and be killed 10 seconds later)
	for (const signal of ["SIGTERM", "SIGINT"]) {
		process.once(signal, () => stop("Stopping (" + signal + ")."));
	}
	// Keys, one at a time (raw mode, so Ctrl+C arrives as a key too)
	if (restartable) {
		process.stdin.setRawMode(true);
		process.stdin.on("data", data => {
			const key = data.toString();
			if (key == "r" || key == "R") {
				stop("Restarting...", server.hasOpenPage() ? RESTART_EXIT_CODE : RESTART_AND_OPEN_EXIT_CODE);
			}
			if (key == "\x03") { stop("Stopping (Ctrl+C)."); }
		});
	}

	if (!args.includes("--no-browser") && !process.env.QHESS_NO_BROWSER) {
		const page = url + (arg("--open") ?? "").replace(/^\/+/, "");
		const opener = process.platform == "win32" ? 'start "" ' : process.platform == "darwin" ? "open " : "xdg-open ";
		exec(opener + '"' + page + '"');
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) == fileURLToPath(import.meta.url)) {
	main();
}

export { startServer, startOnFreePort };
