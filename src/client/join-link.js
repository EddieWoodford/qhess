"use strict";

// Join links: an address that opens the page and joins a multiplayer game straight away, such as
//   https://example.github.io/qhess/?join=TIGER-42
// The Multiplayer tab shows it to copy and as a QR code (multiplayer-view.js); main.js joins the game when the
// page is opened from one. And links to a saved game (?game=<id>: the History tab's Share button), which opens to step
// through (controller.js startReview), at the position after one of its moves if the link names it (&move=40w).
//
// A page opened as localhost (start.bat on this computer) can't send that address to anyone else, so the link
// uses this computer's address on the network instead, which the server tells the page (networkHost).

import { normalizeCode } from "../shared/protocol.js";
import qrcode from "./vendor/qrcode.js";

const JOIN_PARAM = "join";
const GAME_PARAM = "game";
const MOVE_PARAM = "move";
const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

// The game code in the page's address, or null when there isn't one
/** @param {URL | Location} [loc] */
/** @param {URL | Location} [loc] */
function codeFromUrl(loc = globalThis.location) {
	return normalizeCode(new URL(loc.href).searchParams.get(JOIN_PARAM));
}

// The page's address without the join code, so a reload resumes the game rather than trying to join it again
/** @param {URL | Location} [loc] */
/** @param {URL | Location} [loc] */
function urlWithoutJoin(loc = globalThis.location) {
	const url = new URL(loc.href);
	url.searchParams.delete(JOIN_PARAM);
	return url.href;
}

/** @param {URL | Location} [loc] */
/** @param {URL | Location} [loc] */
function isLocalHost(loc = globalThis.location) {
	return LOCAL_HOSTNAMES.includes(loc.hostname);
}

// The link a friend opens to join the game with this code. networkHost ("192.168.1.20") replaces a localhost
// address; without one, a localhost link is still made (it works for another tab on this computer).
/** @param {string} code @param {URL | Location} [loc] @param {string | null} [networkHost] */
/** @param {string} code @param {URL | Location} [loc] @param {string | null} [networkHost] */
function joinLink(code, loc = globalThis.location, networkHost = null) {
	return pageLink(JOIN_PARAM, code, loc, networkHost);
}

// The link to the saved game with this id, likewise. move ("40w"): it opens at the position after that move.
/** @param {string} id @param {URL | Location} [loc] @param {string | null} [networkHost] @param {string | null} [move] */
function gameLink(id, loc = globalThis.location, networkHost = null, move = null) {
	const link = pageLink(GAME_PARAM, id, loc, networkHost);
	return move === null ? link : link + "&" + MOVE_PARAM + "=" + move;
}

// The move a link to the position being shown names ("40w"), or null at the game's end, where links open anyway.
// replay: see controller.js ui.replay
/** @param {string[]} record @param {number} replay */
function moveShown(record, replay) {
	const plies = 2 * replay;
	return replay == -1 || plies >= record.length ? null : record[plies - 1].split(".")[0];
}

// How many plies of the record to show for a link's move: all of them if it names none, or one that isn't there
/** @param {string[]} record @param {string | null} move */
function pliesToShow(record, move) {
	const i = record.findIndex(line => line.split(".")[0] === move?.toLowerCase());
	return i == -1 ? record.length : i + 1;
}

/** @param {string} param @param {string} value @param {URL | Location} loc @param {string | null} networkHost */
function pageLink(param, value, loc, networkHost) {
	const url = new URL(loc.href);
	url.search = "";
	url.hash = "";
	url.searchParams.set(param, value);
	if (networkHost && isLocalHost(loc)) {
		url.hostname = networkHost;
	}
	return url.href;
}

// This computer's address on the network, from the server, when the page is opened as localhost. null otherwise,
// or when the server doesn't know one.
/** @param {URL | Location} [loc] */
/** @param {URL | Location} [loc] */
async function networkHost(loc = globalThis.location) {
	if (!isLocalHost(loc)) { return null; }
	try {
		const res = await fetch(new URL("network-address", loc.href), { cache: "no-store" });
		const { addresses } = await res.json();
		return addresses?.[0] ?? null;
	} catch {
		return null;
	}
}

function makeQr(text) {
	const qr = qrcode(0, "M"); // 0: the smallest size that fits. M: survives about 15% of it being unreadable
	qr.addData(text);
	qr.make();
	return qr;
}

// A QR code of text, as an SVG element string (black on white, with the quiet border scanners need)
function qrSvg(text) {
	return makeQr(text).createSvgTag({ cellSize: 4, margin: 16, scalable: true, alt: "QR code of the join link" });
}

// The QR code's squares: rows of booleans, true for dark. For the tests.
function qrMatrix(text) {
	const qr = makeQr(text);
	const n = qr.getModuleCount();
	return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

export { JOIN_PARAM, GAME_PARAM, MOVE_PARAM, codeFromUrl, urlWithoutJoin, joinLink, gameLink, moveShown, pliesToShow, networkHost, qrSvg, qrMatrix };
