// Experiments on what revealing a strong piece early costs, by self-play (Hard's search on a positions budget, never
// the opening book). All against the scoring from before them (IDEAS.old), though evaluate.js has freedomDouble now,
// so that later games can be added to the saved ones. Each run writes one JSON line per game and carries on from what its file already has.
//
//   node tools/reveal-tests.js cost  OUT.jsonl openings nodes [part parts names]
//     What a reveal costs by itself. From a sensible opening, one side has something done to it, at no cost in time:
//     TREATMENTS. The computer (old scoring) then plays both sides. Each opening is played with White treated and with
//     Black treated, so who stands better or moves first cancels out: the treated side's score, 50% if it's free.
//   node tools/reveal-tests.js match OUT.jsonl openings nodes [part parts]
//     Scoring ideas (IDEAS: changes to evaluate.js, made in a copy) against the old scoring, from both sides
//     of each opening.
//   node tools/reveal-tests.js report OUT.jsonl ...
// part of parts: play only every parts-th opening, to share the work between processes (two at most, by the user's
// wish); 100 1 starts at opening 101. names: only these, with commas between.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createInitialState, cloneState, getPieces } from "../src/engine/state.js";
import { applyMove, refreshChecks } from "../src/engine/game.js";
import { updateOptionsFromEntanglement } from "../src/engine/entanglement.js";
import { blankMove } from "../src/engine/turns.js";
import { lostValue } from "../src/engine/ai/evaluate.js";
/** @typedef {import("../src/engine/state.js").GameState} GameState */
/** @typedef {import("../src/engine/piece.js").Piece} Piece */

const OPENING_PLIES = 8;
const MAX_PLIES = 160;
const ADJUDICATE = 300; // at MAX_PLIES: ahead by more material than this wins
const DECIDED = 1500, DECIDED_PLIES = 8; // this far ahead in material for this many plies running wins

// What is done to a side in "cost" (null: it can't be here)
const could = (piece, waves) => piece.captured == -1 && !piece.promoted && [...waves].every(w => piece.waves().includes(w));
const home = piece => (piece.color == "w" ? piece.r >= 6 : piece.r <= 1);
/** @type {Record<string, { pick: (piece: Piece) => boolean, lose: string, capture?: boolean }>} */
const TREATMENTS = {
	// A piece at home that could be anything is seen to be a queen or rook; one already out that could be a queen or
	// something lesser (king, knight, pawn), to be a queen, rook or bishop
	home: { pick: p => home(p) && could(p, "QRP"), lose: "KBNP" },
	out: { pick: p => !home(p) && could(p, "Q") && /[KNP]/.test(p.waves()), lose: "KNP" },
	// For scale: a pawn is lost
	pawn: { pick: p => home(p) && could(p, "QRP"), lose: "KQBNR", capture: true },
};

// Scoring ideas: what replaces evaluate.js's FREEDOM_BONUS line for each piece (theirs: the opponent's pieces)
const CURRENT_LINE = "score += FREEDOM_BONUS * typesOf(bits);";
const KNOWN_LINE = "score += KNOWN_WEIGHT * (valueOfBits(bits) - UNKNOWN_VALUE);";
const known = weight => "score += (" + weight + ") * (valueOfBits(bits) - UNKNOWN_VALUE);";
// worths: of each type a piece could be, P, R, N, B, Q, K
const free = worths => "score += freedomOf(bits, " + JSON.stringify(worths) + ");";
/** @type {Record<string, string>} */
const IDEAS = {
	// A bonus for pieces known to be strong: what the others play against
	old: KNOWN_LINE,
	// No worth in knowing a piece is strong until the opponent's pieces are settled, then as now
	neutral: known("0.25 * (1 - unsettled(theirs))"),
	// A penalty early on, turning into today's bonus; small, and large
	stage: known("0.25 - 0.35 * unsettled(theirs)"),
	stageBig: known("0.25 - 0.60 * unsettled(theirs)"),
	// Only the danger itself: today's bonus, less for each possible pawn that could come and attack a strong piece
	swarm: KNOWN_LINE + " if (valueOfBits(bits) >= 450) { score -= 25 * chasers(piece, theirs); }",
	// Freedom: every type each piece could still be is worth a little, whatever it is
	freedom: free([10, 10, 10, 10, 10, 10]),
	// Its variations (a wholly unknown piece is worth 60, as above, but for the sizes):
	// smaller and bigger
	freedomHalf: free([5, 5, 5, 5, 5, 5]),
	freedomDouble: free([20, 20, 20, 20, 20, 20]),
	freedomTriple: free([30, 30, 30, 30, 30, 30]),
	freedomQuad: free([40, 40, 40, 40, 40, 40]),
	// each type by its value (P, R, N, B, Q, K: the king 0, as in IDENTITY_VALUES)
	freedomValue: free([100, 500, 300, 300, 900, 0].map(v => v * 60 / 2100)),
	freedomValueDouble: free([100, 500, 300, 300, 900, 0].map(v => v * 120 / 2100)),
	// all 16 identities (eight pawns, two rooks, ...) instead of the 6 types
	freedomAll: "for (let b = bits; b; b &= b - 1) { score += 60 / 16; }",
	// captured pieces count too, so that a capture costs nothing extra: only narrowing does
	freedomKept: free([10, 10, 10, 10, 10, 10]),
};
const CAPTURED_LINE = "if (piece.captured > -1) { continue; }";
const HELPERS = `
const KNOWN_WEIGHT = 0.25, UNKNOWN_VALUE = valueOfBits(0xFFFF);
function freedomOf(bits, worths) {
	let types = 0, sum = 0;
	for (let b = bits; b; b &= b - 1) { types |= 1 << TYPE[31 - Math.clz32(b & -b)]; }
	for (let t = 0; t < 6; t++) { if (types >> t & 1) { sum += worths[t]; } }
	return sum;
}
const TYPE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 5];
// 1 while all 16 pieces could each be a pawn or the queen, 0 once at most 6 could
function unsettled(pieces) {
	let n = 0;
	for (const p of pieces) { if (p.captured == -1 && !p.promoted && (p.optionBits & PAWN_BITS) && (p.optionBits & (1 << 14))) { n++; } }
	return Math.max(0, n - 6) / 10;
}
// The opponent's possible pawns that attack the piece's square as pawns, or would after one or two steps forward
function chasers(piece, pieces) {
	let n = 0;
	for (const p of pieces) {
		if (p.captured > -1 || p.promoted || !(p.optionBits & PAWN_BITS) || Math.abs(p.c - piece.c) != 1) { continue; }
		const steps = (piece.color == "w" ? piece.r - p.r : p.r - piece.r) - 1;
		if (steps >= 0 && steps <= 2) { n++; }
	}
	return n;
}
`;

// A copy of the engine with evaluate.js changed to an idea
/** @param {string} idea @returns {Promise<{ Searcher: typeof import("../src/engine/ai/search.js").Searcher, evaluate: (state: GameState) => number }>} */
async function engineOf(idea) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qhess-" + idea + "-"));
	const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "engine");
	fs.cpSync(src, path.join(dir, "engine"), { recursive: true });
	fs.writeFileSync(path.join(dir, "package.json"), '{ "type": "module" }');
	const file = path.join(dir, "engine", "ai", "evaluate.js");
	let code = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
	for (const [from, to] of [
		[CURRENT_LINE, IDEAS[idea]],
		[CAPTURED_LINE, idea == "freedomKept" ? "if (piece.captured > -1) { const bits = piece.optionBits; " + IDEAS[idea] + " continue; }" : CAPTURED_LINE],
		["function sideScore(pieces, lost, losing) {", HELPERS + "function sideScore(pieces, lost, losing, theirs) {"],
		["myLost - theirLost >= WINNING)", "myLost - theirLost >= WINNING, theirs)"],
		["theirLost - myLost >= WINNING)", "theirLost - myLost >= WINNING, mine)"],
	]) {
		if (code.split(from).length != 2) { throw new Error("evaluate.js has changed: can't find " + from); }
		code = code.replace(from, () => to);
	}
	fs.writeFileSync(file, code);
	const { Searcher } = await import(pathToFileURL(path.join(dir, "engine", "ai", "search.js")).href);
	const { evaluate } = await import(pathToFileURL(file).href);
	fs.rmSync(dir, { recursive: true, force: true }); // (loaded: no longer needed)
	return { Searcher, evaluate };
}
const { Searcher, evaluate } = await engineOf("old");

// Seeded random numbers, so that every game can be played again
function random(seed) {
	let a = seed;
	return () => {
		a = (a + 0x6D2B79F5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// A sensible, varied, about even position: each turn any within 60 centipawns of the best a ply deep
/** @returns {GameState} */
function opening(rng) {
	for (;;) {
		const state = createInitialState();
		applyMove(state, blankMove());
		for (let ply = 0; ply < OPENING_PLIES; ply++) {
			const choice = new Searcher().chooseTurn(state, { depth: 1, randomness: 60, quiescence: 4 }, rng);
			if (choice) { applyMove(state, choice.move); }
		}
		if (Math.abs(evaluate(state)) <= 150) { return state; }
	}
}

// Do a treatment to one side: a random piece of those it can be done to. null if none.
/** @param {GameState} from @param {string} name @param {"w" | "b"} color @returns {GameState | null} */
function treated(from, name, color, rng) {
	const { pick, lose, capture } = TREATMENTS[name];
	const state = cloneState(from);
	const pieces = getPieces(state, color).filter(pick);
	while (pieces.length) {
		const [piece] = pieces.splice(Math.floor(rng() * pieces.length), 1);
		const before = getPieces(state, color).map(p => p.optionBits);
		piece.removewaves(lose);
		try {
			updateOptionsFromEntanglement(state, color);
		} catch { // (no army has it: try another)
			getPieces(state, color).forEach((p, i) => { p.optionBits = before[i]; });
			continue;
		}
		if (capture) {
			state.board[piece.r][piece.c] = null;
			piece.captured = state.turnNumber;
		}
		refreshChecks(state, state.turnColor);
		return state;
	}
	return null;
}

// Play on: White's score (1, 0.5 or 0), and how it ended
/** @param {GameState} state @param {{ w: InstanceType<typeof Searcher>, b: InstanceType<typeof Searcher> }} players @param {number} nodes */
function playOut(state, players, nodes, rng) {
	const lead = () => lostValue(getPieces(state, "b")) - lostValue(getPieces(state, "w"));
	let ply = 0, decided = 0;
	for (; ply < MAX_PLIES && state.result === null && Math.abs(decided) < DECIDED_PLIES; ply++) {
		const choice = players[state.turnColor].chooseTurn(state, { depth: 8, nodes, randomness: 0, quiescence: 4 }, rng);
		if (choice === null) { break; }
		const result = applyMove(state, choice.move);
		if (!result.ok) { throw new Error("illegal turn " + JSON.stringify(choice.move) + ": " + result.error); }
		const l = lead();
		decided = l >= DECIDED ? Math.max(0, decided) + 1 : l <= -DECIDED ? Math.min(0, decided) - 1 : 0;
	}
	if (state.result == "checkmate") { return { white: state.turnColor == "w" ? 0 : 1, end: "mate", ply }; }
	if (state.result) { return { white: 0.5, end: "stalemate", ply }; }
	const l = lead();
	return { white: l > ADJUDICATE ? 1 : l < -ADJUDICATE ? 0 : 0.5, end: ply < MAX_PLIES ? "decided" : "unfinished", ply };
}

/** @param {string[]} files */
function report(files) {
	/** @type {Map<string, Map<number, number[]>>} */
	const scores = new Map(); // by what was tried, then by opening
	const ends = {};
	for (const line of files.flatMap(f => fs.readFileSync(f, "utf8").trim().split("\n")).filter(Boolean)) {
		const g = JSON.parse(line);
		if (g.score === undefined) { continue; }
		ends[g.end] = (ends[g.end] ?? 0) + 1;
		if (!scores.has(g.name)) { scores.set(g.name, new Map()); }
		const by = /** @type {Map<number, number[]>} */ (scores.get(g.name));
		by.set(g.seed, [...(by.get(g.seed) ?? []), g.score]);
	}
	for (const [name, by] of scores) {
		// Each opening's pair of games is one sample, as the two aren't independent
		const pairs = [...by.values()].filter(p => p.length == 2).map(p => (p[0] + p[1]) / 2);
		const mean = pairs.reduce((a, b) => a + b, 0) / pairs.length;
		const sd = Math.sqrt(pairs.reduce((a, p) => a + (p - mean) ** 2, 0) / Math.max(1, pairs.length - 1));
		const margin = 1.96 * sd / Math.sqrt(pairs.length);
		console.log(name.padEnd(9), String(pairs.length * 2).padStart(4), "games", (100 * mean).toFixed(1) + "%", "+-" + (100 * margin).toFixed(1));
	}
	console.log(ends);
}

const [mode, out, ...rest] = process.argv.slice(2);
if (mode == "report") {
	report([out, ...rest]);
} else if (mode == "cost" || mode == "match") {
	const [openings, nodes, part = 0, parts = 1] = rest.slice(0, 4).map(Number);
	const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim().split("\n").filter(Boolean)
		.map(line => JSON.parse(line)).map(g => [g.name, g.seed, g.color].join()) : []);
	const names = rest[4]?.split(",") ?? Object.keys(mode == "cost" ? TREATMENTS : IDEAS).filter(name => name != "old");
	/** @type {Record<string, typeof Searcher>} */
	const Ideas = {};
	if (mode == "match") { for (const name of names) { Ideas[name] = (await engineOf(name)).Searcher; } }
	for (let seed = 1 + part; seed <= openings; seed += parts) {
		const start = opening(random(seed));
		for (const name of names) {
			// Both sides or neither: a treatment that only one side can have would leave half a pair
			const starts = { w: start, b: start };
			if (mode == "cost") {
				const w = treated(start, name, "w", random(seed * 1000 + 1)), b = treated(start, name, "b", random(seed * 1000 + 1));
				if (!w || !b) { continue; }
				Object.assign(starts, { w, b });
			}
			for (const color of /** @type {("w" | "b")[]} */ (["w", "b"])) {
				if (done.has([name, seed, color].join())) { continue; }
				const players = { w: new Searcher(), b: new Searcher() };
				if (mode == "match") { players[color] = new Ideas[name](); }
				const began = performance.now();
				const { white, end, ply } = playOut(cloneState(starts[color]), players, nodes, random(seed));
				fs.appendFileSync(out, JSON.stringify({ name, seed, color, score: color == "w" ? white : 1 - white, end, ply,
					s: Math.round((performance.now() - began) / 1000) }) + "\n");
			}
		}
	}
} else {
	console.log("node tools/reveal-tests.js cost|match OUT.jsonl openings nodes [part parts], or report OUT.jsonl ...");
}
