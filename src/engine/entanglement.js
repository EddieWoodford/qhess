"use strict";

import { getPieces } from "./state.js";
/** @typedef {import("./state.js").GameState} GameState */

// Piece collapse: which identities each piece can still have, given that the whole army must
// still be assignable. Pure functions on a side's 16 option masks (one 16-bit number per piece); no page code.

// What it does: for each colour, a (piece, identity) pair stays only if some complete
// assignment of the 16 identities to the 16 pieces uses it. This is Regin's AllDifferent
// filter: find one perfect matching, orient the edges, and keep an unmatched edge only if
// its two endpoints are in the same strongly connected component.
//
// One pass reaches the fixed point, because deleting edges that are in no perfect
// matching never changes the set of perfect matchings. No restart loop is needed.

// Pure helper (no globals, easy to test on its own).
// masks: one number per piece, bit c set if the piece can still be identity c (P1..P8, R1, R2, N1, N2, Bb, Bw, Q,
// K: as Piece.optionBits). As many identities as pieces, at most 31.
// Returns NEW masks with every pair that cannot appear in any complete assignment cleared, or null if there is
// no complete assignment at all.
/** @param {number[]} masks @returns {number[] | null} */
function filterMasks(masks) {
	const n = masks.length;

	// 1. Find one perfect matching with augmenting paths (Kuhn's algorithm). `seen`: the columns visited this try.
	const matchOfRow = Array(n).fill(-1);
	const matchOfCol = Array(n).fill(-1);
	let seen = 0;
	function augment(r) {
		for (let left = masks[r]; left !== 0; left &= left - 1) {
			const c = 31 - Math.clz32(left & -left); // the lowest bit still left
			if ((seen >> c) & 1) { continue; }
			seen |= 1 << c;
			if (matchOfCol[c] === -1 || augment(matchOfCol[c])) {
				matchOfCol[c] = r;
				matchOfRow[r] = c;
				return true;
			}
		}
		return false;
	}
	for (let r = 0; r < n; r++) {
		seen = 0;
		if (!augment(r)) {
			return null; // some piece can't be given an identity, so the masks are impossible
		}
	}

	// 2. Directed graph on 2n nodes: rows are 0..n-1, columns are n..2n-1.
	// Matched edges point row -> column, unmatched edges point column -> row.
	// A cycle in this graph is an alternating cycle, so an unmatched edge lies on one
	// exactly when its endpoints are in the same strongly connected component.
	// rowsOfCol[c]: the rows with an unmatched edge to column c, as bits
	const rowsOfCol = Array(n).fill(0);
	for (let r = 0; r < n; r++) {
		for (let left = masks[r] & ~(1 << matchOfRow[r]); left !== 0; left &= left - 1) {
			rowsOfCol[31 - Math.clz32(left & -left)] |= 1 << r;
		}
	}

	// 3. Tarjan's strongly connected components (at most 62 nodes, so recursion is fine).
	const idx = Array(2 * n).fill(-1);
	const low = Array(2 * n).fill(0);
	const onStack = Array(2 * n).fill(false);
	const comp = Array(2 * n).fill(-1);
	const stack = [];
	let counter = 0;
	let nComp = 0;
	function visit(v, w) {
		if (idx[w] === -1) {
			strong(w);
			low[v] = Math.min(low[v], low[w]);
		} else if (onStack[w]) {
			low[v] = Math.min(low[v], idx[w]);
		}
	}
	function strong(v) {
		idx[v] = low[v] = counter++;
		stack.push(v);
		onStack[v] = true;
		if (v < n) {
			visit(v, n + matchOfRow[v]);
		} else {
			for (let left = rowsOfCol[v - n]; left !== 0; left &= left - 1) {
				visit(v, 31 - Math.clz32(left & -left));
			}
		}
		if (low[v] === idx[v]) {
			let w;
			do {
				w = stack.pop();
				onStack[w] = false;
				comp[w] = nComp;
			} while (w !== v);
			nComp++;
		}
	}
	for (let v = 0; v < 2 * n; v++) {
		if (idx[v] === -1) { strong(v); }
	}

	// 4. Keep matched edges, and unmatched edges whose endpoints share a component.
	return masks.map((mask, r) => {
		let kept = 1 << matchOfRow[r];
		for (let left = mask; left !== 0; left &= left - 1) {
			const c = 31 - Math.clz32(left & -left);
			if (comp[r] === comp[n + c]) { kept |= 1 << c; }
		}
		return kept;
	});
}

// filterMasks for a square 0/1 matrix (rows = pieces, cols = identities): a NEW matrix, or null
function filterOptionMatrix(OM) {
	const masks = OM.map(row => row.reduce((bits, v, c) => bits | ((v === 1 ? 1 : 0) << c), 0));
	const filtered = filterMasks(masks);
	return filtered && filtered.map(mask => OM.map((_, c) => (mask >> c) & 1));
}

// Option matrix for a list of pieces: one row per piece (its options array)
function getOM(pieces) {
	return pieces.map(piece => piece.options);
}

// filterMasks, remembering its answers: a search tries many moves that leave an army's masks as they were,
// or as another move left them. Keyed by the masks. Returns the cached array: don't change it.
const filterCache = new Map();
const FILTER_CACHE_SIZE = 100000;
/** @param {number[]} masks */
function cachedFilter(masks) {
	const key = masks.join(",");
	let filtered = filterCache.get(key);
	if (filtered === undefined) {
		if (filterCache.size >= FILTER_CACHE_SIZE) { filterCache.clear(); }
		filtered = filterMasks(masks);
		filterCache.set(key, filtered);
	}
	return filtered;
}

// Collapse each colour's pieces (colors: "w", "b", "wb" or an array; default both) so that every
// remaining identity is part of some complete army
/** @param {GameState} state @param {string | string[]} [colors] */
function updateOptionsFromEntanglement(state, colors) {
	if (colors == undefined) {
		colors = ["w", "b"];
	}
	if (typeof colors === "string") {
		// The old code was sometimes called with a bare "w" or "b"
		colors = colors.split("");
	}
	for (const color of colors) {
		const pieces = getPieces(state, color);
		const filtered = cachedFilter(pieces.map(piece => piece.optionBits));
		if (filtered === null) {
			throw new Error("no complete army fits the " + (color == "w" ? "White" : "Black") + " pieces' possibilities");
		}
		for (let pi = 0; pi < pieces.length; pi++) {
			pieces[pi].optionBits = filtered[pi];
		}
	}
}

export { filterMasks, filterOptionMatrix, getOM, updateOptionsFromEntanglement };
