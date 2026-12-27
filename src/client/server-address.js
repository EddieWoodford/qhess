"use strict";

// Where the multiplayer server is.
//
// Opened from a Qhess server (start.bat on this computer, or the hosted one), the page uses that same server.
// Opened from a static host that can't run one (GitHub Pages), it uses the hosted server instead. The hosted
// server sleeps when nobody has used it for a while and takes up to a minute to start again, so such a page
// wakes it as soon as it loads (wakeServer), to have it ready by the time someone starts a game.

import { SOCKET_PATH } from "../shared/protocol.js";

// Hosts that serve the page's files but have no Qhess server of their own (their names, or how they end), and the hosted
// server's address for each. accounts: whether one can sign in there. The server's cookie only goes along from a page
// on the same site: browsers block other sites' cookies.
const STATIC_HOSTS = [
	{ page: "qhess.thimble.au", server: "api.qhess.thimble.au", accounts: true },
	{ page: ".github.io", server: "qhess-production.up.railway.app", accounts: false },
];

/** @param {URL | Location} [loc] */
function staticHost(loc) {
	return loc && STATIC_HOSTS.find(({ page }) => page.startsWith(".") ? loc.hostname.endsWith(page) : loc.hostname == page);
}

// true when the page has no server of its own and uses the hosted one
/** @param {URL | Location} [loc] */
function usesHostedServer(loc = globalThis.location) {
	return !!staticHost(loc);
}

// Whether the page can ask the server who is signed in (account.js)
/** @param {URL | Location} [loc] */
function hasAccounts(loc = globalThis.location) {
	return staticHost(loc)?.accounts ?? true;
}

// The websocket address of the multiplayer server
/** @param {URL | Location} [loc] */
function socketUrl(loc = globalThis.location) {
	const host = staticHost(loc);
	if (host) { return "wss://" + host.server + SOCKET_PATH; }
	return (loc.protocol == "https:" ? "wss://" : "ws://") + loc.host + SOCKET_PATH;
}

// The address of something else on that server, such as "api/games"
/** @param {string} path @param {URL | Location} [loc] */
function serverUrl(path, loc = globalThis.location) {
	const host = staticHost(loc);
	return host ? "https://" + host.server + "/" + path : new URL("/" + path, loc.href).href;
}

// Start the hosted server waking up, if the page uses it. Any request wakes it; the answer isn't needed
// ("no-cors": the browser doesn't let the page read it, but it is still sent).
/** @param {URL | Location} [loc] */
function wakeServer(loc = globalThis.location) {
	if (!usesHostedServer(loc)) { return; }
	fetch(serverUrl("", loc), { mode: "no-cors", cache: "no-store" }).catch(() => {});
}

// Reload the page when its server restarts (start.bat's r key), so it runs the code as it is now. The server's
// "server-start" stream sends its start time and stays open; when it drops, the page reconnects, and a different
// time means a new server. A server without live reload answers 204, which ends it.
/** @param {URL | Location} [loc] */
function reloadOnServerRestart(loc = globalThis.location) {
	if (usesHostedServer(loc) || typeof EventSource == "undefined") { return; }
	/** @type {string | null} */
	let started = null;
	new EventSource(new URL("server-start", loc.href)).onmessage = e => {
		if (started === null) {
			started = e.data;
		} else if (e.data != started) {
			location.reload();
		}
	};
}

export { usesHostedServer, hasAccounts, socketUrl, serverUrl, wakeServer, reloadOnServerRestart };
