"use strict";
/** @typedef {import("./state.js").GameState} GameState */

// A compact fingerprint of a game position, for checking that two copies of a game agree.
// Used by the tests (tests/node, and the same scheme as tests/test.html's snapshots) and by multiplayer
// clients and the server to detect a copy of the game that has drifted from the official one.
// Don't name a file the page loads "fingerprint...": content blockers refuse scripts with that in their name,
// and the page can't start without this one.

// Everything about the game position that matters, as plain data (see state.js)
function positionSummary(s) {
	const pieceState = p => [
		String.fromCharCode(97 + p.c) + (8 - p.r),
		"cap" + p.captured,
		"moved" + p.hasmoved,
		p.options.join(""),
		p.promoted ? "promoted " + p.promotedOptions.join("") : "",
	].join(" ").trim();
	return {
		turn: s.turnNumber + s.turnColor,
		enPassant: { coords: s.epCoords.slice(), color: s.epColor },
		potentialCheck: { king: s.pcKing, color: s.pcColor },
		autoCheck: s.autoCheck,
		potCheck: s.potCheck,
		white: s.pieces.w.map(pieceState),
		black: s.pieces.b.map(pieceState),
	};
}

// FNV-1a hash of a string, as 8 hex digits
function hash(str) {
	let h = 0x811c9dc5;
	for (let i = 0; i < str.length; i++) {
		h ^= str.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, "0");
}

// The fingerprint of a position: the same value tests/snapshots.json records as a "plyHash"
/** @param {GameState} state */
function positionHash(state) {
	return hash(JSON.stringify(positionSummary(state)));
}

// One 32-bit step of MurmurHash3: hash h with the 32-bit value k mixed in
function mix(h, k) {
	k = Math.imul(k, 0xcc9e2d51);
	k = (k << 15) | (k >>> 17);
	h ^= Math.imul(k, 0x1b873593);
	h = (h << 13) | (h >>> 19);
	return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

// MurmurHash3's last step, spreading every bit of h over all of them
function finish(h) {
	h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return (h ^ (h >>> 16)) >>> 0;
}

// A fast key for a position, as a number: for the computer opponent's search, which compares many positions
// (legalTurns de-duplicates by it; a search's table of positions it has seen is keyed by it). The same as
// positionHash except that it leaves out the turn number (the same position at a later turn is the same position,
// but move 0 isn't) and when a captured piece was taken. 53 bits: two 32-bit hashes, so a collision is
// vanishingly unlikely.
/** @param {GameState} state @returns {number} */
function positionKey(state) {
	let a = 0, b = 0x9747b28c;
	for (const pieces of [state.pieces.w, state.pieces.b]) {
		for (const p of pieces) {
			const where = (p.captured > -1 ? 64 : p.r * 8 + p.c) | (p.hasmoved << 7) | (p.promoted << 8);
			const options = p.optionBits | (p.promotedBits << 16);
			a = mix(mix(a, where), options);
			b = mix(mix(b, options), where);
		}
	}
	const ep = state.epCoords.length ? state.epCoords[0] * 8 + state.epCoords[1] + 1 : 0;
	const flags = (state.turnColor == "w" ? 1 : 0) | ((state.turnNumber == 0 ? 1 : 0) << 1)
		| ((state.autoCheck ? 1 : 0) << 2) | ((state.potCheck ? 1 : 0) << 3) | ((state.pcKing + 1) << 4)
		| ((state.pcColor == "w" ? 1 : state.pcColor == "b" ? 2 : 0) << 9) | (ep << 11)
		| ((state.epColor == "w" ? 1 : state.epColor == "b" ? 2 : 0) << 18);
	a = finish(mix(a, flags));
	b = finish(mix(b, flags ^ 0x5bd1e995));
	return a * 2 ** 21 + (b >>> 11);
}

export { positionSummary, hash, positionHash, positionKey };
