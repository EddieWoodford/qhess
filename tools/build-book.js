// Builds the opening book (src/engine/ai/book-data.js; format in src/engine/ai/book.js) a position at a time,
// carrying on from the book already there, so it can be stopped (Ctrl+C) and run again to grow it.
//   node tools/build-book.js 200             search 200 more positions
//   node tools/build-book.js 200 --workers 2 --depth 4 --exact 6 --max-ply 12
// Each position is searched afresh (a new Searcher: the same answer whatever was searched before) to --depth plies,
// with Hard's captures at the end (quiescence 4), and its best --exact turns kept with exact scores. A book that
// isn't empty keeps its own --depth and --exact.
//
// Which position next: the one a game is likeliest to reach, from the position after Black's move-0 pass. A
// position's chance is the likeliest way to it through the book, where each of a book position's turns is played
// with a chance by its score: softmax with TEMPERATURE centipawns (a strong player, but not always the best turn).
// Both sides' turns are treated the same, so the one book serves the computer as White and as Black. Positions
// --max-ply or more plies in are left out.

import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { writeFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInitialState, cloneState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { blankMove, legalTurns } from "../src/engine/turns.js";
import { getHistoryLines, parseMoveText } from "../src/engine/notation.js";
import { Searcher, SearchJob } from "../src/engine/ai/search.js";
import { canonicalKey } from "../src/engine/ai/book.js";

const BOOK_FILE = fileURLToPath(new URL("../src/engine/ai/book-data.js", import.meta.url));
const TEMPERATURE = 50;
const QUIESCENCE = 4;

// The state after these plies (state.history)
function replay(history) {
	const state = createInitialState();
	for (const line of getHistoryLines(history)) {
		const { turn, ...move } = parseMoveText(line);
		if (!applyMove(state, move).ok) { throw new Error("can't replay " + line); }
	}
	return state;
}

if (!isMainThread) {
	// A worker: search each position it is sent ({ history, depth, exact }), answering with its best turns
	parentPort?.on("message", ({ history, depth, exact }) => {
		const state = replay(history);
		const start = performance.now();
		const job = new SearchJob(new Searcher(), state, { depth, randomness: 0, quiescence: QUIESCENCE, exact });
		while (job.step(Infinity) === undefined) { /* until done */ }
		const turns = job.scored.slice(0, exact).map(s => ({ move: s.turn.move, score: Math.round(s.score) }));
		parentPort?.postMessage({ history, turns, nodes: job.nodes, ms: performance.now() - start });
	});
} else {
	await main();
}

async function main() {
	const args = process.argv.slice(2);
	const option = (name, fallback) => {
		const i = args.indexOf("--" + name);
		return i < 0 ? fallback : Number(args.splice(i, 2)[1]);
	};
	const workers = option("workers", 2), maxPly = option("max-ply", 12);
	let depth = option("depth", 4), exact = option("exact", 6);
	const wanted = Number(args[0] ?? 10);

	const data = (await import(new URL("../src/engine/ai/book-data.js", import.meta.url).href)).default;
	/** @type {Map<number, { key: number, score: number }[]>} */
	const raw = new Map(Object.entries(data.positions).map(([key, turns]) => [parseInt(key, 36),
		turns.split(",").map(t => ({ key: parseInt(t.split(":")[0], 36), score: Number(t.split(":")[1]) }))]));
	if (raw.size > 0 && (data.depth != depth || data.exact != exact)) {
		console.log("the book is depth " + data.depth + ", exact " + data.exact + ": carrying on with those");
		depth = data.depth;
		exact = data.exact;
	}

	// Every position reachable through the book: its state, chance, and plies from the root
	/** @type {Map<number, { state: any, chance: number, ply: number }>} */
	const known = new Map();
	const root = createInitialState();
	applyMove(root, blankMove());
	// Take in a position (reached with this chance), and what the book has after it
	const reach = (state, chance, ply) => {
		const key = canonicalKey(state);
		const had = known.get(key);
		if (had && had.chance >= chance) { return; }
		known.set(key, { state, chance, ply: had ? Math.min(had.ply, ply) : ply });
		const turns = raw.get(key);
		if (!turns) { return; }
		const best = Math.max(...turns.map(t => t.score));
		const weights = turns.map(t => Math.exp((t.score - best) / TEMPERATURE));
		const total = weights.reduce((a, b) => a + b, 0);
		const chanceOf = new Map(turns.map((t, i) => [t.key, weights[i] / total]));
		const seen = new Set();
		for (const turn of legalTurns(state, { potentialChecks: false, results: false })) {
			const after = canonicalKey(turn.after);
			if (!chanceOf.has(after) || seen.has(after)) { continue; }
			seen.add(after);
			reach(turn.after, chance * /** @type {number} */ (chanceOf.get(after)), ply + 1);
		}
	};
	reach(root, 1, 0);

	const busy = new Set();
	const next = () => {
		/** @type {[number, { state: any, chance: number, ply: number }] | null} */
		let best = null;
		for (const [key, pos] of known) {
			if (raw.has(key) || busy.has(key) || pos.ply >= maxPly) { continue; }
			if (best === null || pos.chance > best[1].chance) { best = [key, pos]; }
		}
		return best;
	};

	let done = 0, started = 0;
	const write = () => {
		const lines = [...raw].filter(([, turns]) => turns.length > 0).sort((a, b) => a[0] - b[0])
			.map(([key, turns]) => JSON.stringify(key.toString(36)) + ": "
				+ JSON.stringify(turns.map(t => t.key.toString(36) + ":" + t.score).join(",")));
		const text = "// The opening book (see book.js), written by tools/build-book.js: don't edit by hand.\n"
			+ "export default { depth: " + depth + ", exact: " + exact + ", positions: {\n"
			+ lines.map(l => l + ",\n").join("") + "} };\n";
		writeFileSync(BOOK_FILE + ".tmp", text);
		renameSync(BOOK_FILE + ".tmp", BOOK_FILE);
	};

	console.log("book: " + raw.size + " positions; " + wanted + " more, depth " + depth + ", exact " + exact
		+ ", " + workers + " workers");
	await new Promise(resolve => {
		const pool = [];
		const give = worker => {
			const pick = started < wanted ? next() : null;
			if (pick === null) {
				worker.terminate();
				pool.splice(pool.indexOf(worker), 1);
				if (pool.length == 0) { resolve(undefined); }
				return;
			}
			started++;
			const [key, pos] = pick;
			busy.add(key);
			worker.once("message", ({ turns, nodes, ms }) => {
				busy.delete(key);
				const entries = [];
				for (const { move, score } of turns) {
					const after = cloneState(pos.state);
					if (!applyMove(after, move).ok) { throw new Error("book turn didn't play"); }
					const k = canonicalKey(after);
					if (!entries.some(e => e.key == k)) { entries.push({ key: k, score }); }
				}
				if (entries.length > 0) {
					raw.set(key, entries);
					known.delete(key);
					reach(pos.state, pos.chance, pos.ply);
				} else {
					raw.set(key, []); // (the game is over there: nothing to keep, but not to search again this run)
				}
				done++;
				write();
				console.log(done + "/" + wanted + ": ply " + pos.ply + ", chance " + pos.chance.toExponential(2)
					+ ", " + nodes + " positions in " + (ms / 1000).toFixed(1) + " s; best " + entries[0]?.score
					+ "; book " + [...raw.values()].filter(t => t.length).length);
				give(worker);
			});
			worker.postMessage({ history: pos.state.history, depth, exact });
		};
		for (let i = 0; i < workers; i++) {
			const worker = new Worker(new URL(import.meta.url));
			pool.push(worker);
		}
		for (const worker of pool.slice()) { give(worker); }
	});
}
