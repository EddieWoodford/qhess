// Builds the opening book (src/engine/ai/book-data.js; format in src/engine/ai/book.js) a position at a time,
// carrying on from the book already there, so it can be stopped (Ctrl+C) and run again to grow it.
//   node tools/build-book.js 200             search 200 more positions
//   node tools/build-book.js 200 --workers 2 --depth 4 --exact 6 --max-ply 12
// Each position is searched afresh (a new Searcher: the same answer whatever was searched before) to --depth plies,
// with Hard's captures at the end (quiescence 4), and its best --exact turns kept with exact scores. A book that
// isn't empty keeps its own --depth and --exact.
//
// Which position next: the likeliest one, in a game the computer plays from the book, where it is the computer's
// turn and the book has no answer; for the computer as White and as Black alike, from the position after Black's
// move-0 pass. The computer's own turns are those bookChoice would play (as the scores stand now), equally likely.
// The opponent may play any turn: a quick search (RANK) ranks them, and replyWeights says how likely each is. The
// positions where the opponent is to move need no search of their own. Positions --max-ply or more plies in are
// left out.

import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { writeFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createInitialState, cloneState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { blankMove, legalTurns } from "../src/engine/turns.js";
import { getHistoryLines, parseMoveText } from "../src/engine/notation.js";
import { Searcher, SearchJob } from "../src/engine/ai/search.js";
import { canonicalKey, readBook, BOOK_MARGIN } from "../src/engine/ai/book.js";
/** @typedef {import("../src/engine/state.js").GameState} GameState */
/** @typedef {import("../src/shared/protocol.js").Move} Move */
/** @typedef {{ key: number, move: Move, score: number }} Found */
/** @typedef {{ key: number, chance: number, ply: number, ours: boolean, state: () => GameState }} Node */

const BOOK_FILE = fileURLToPath(new URL("../src/engine/ai/book-data.js", import.meta.url));
const QUIESCENCE = 4;

// The opponent's turns are ranked by a search about as deep as Hard's in the opening, and the chance shared out:
// some to the best turn there (what Hard plays), some by score (softmax with TEMPERATURE centipawns, over the
// turns scored exactly), and the rest evenly over every turn, as people play all sorts
const RANK = { depth: 2, exact: 12 };
const BEST_SHARE = 0.3, SCORE_SHARE = 0.4;
const TEMPERATURE = 50;

/** @param {Found[]} turns  best first @returns {number[]} */
function replyWeights(turns) {
	const best = turns[0].score;
	const ties = turns.slice(0, RANK.exact).filter(t => t.score == best).length;
	const byScore = turns.map((t, i) => i < RANK.exact ? Math.exp((t.score - best) / TEMPERATURE) : 0);
	const total = byScore.reduce((a, b) => a + b, 0);
	return turns.map((_, i) => (i < ties ? BEST_SHARE / ties : 0) + SCORE_SHARE * byScore[i] / total
		+ (1 - BEST_SHARE - SCORE_SHARE) / turns.length);
}

// The state after these plies (state.history)
function replay(history) {
	const state = createInitialState();
	for (const line of getHistoryLines(history)) {
		const { turn, ...move } = parseMoveText(line);
		if (!applyMove(state, move).ok) { throw new Error("can't replay " + line); }
	}
	return state;
}

// A binary heap of nodes, the likeliest first
/** @param {Node[]} heap @param {Node} node */
function push(heap, node) {
	let i = heap.push(node) - 1;
	while (i > 0) {
		const parent = (i - 1) >> 1;
		if (heap[parent].chance >= heap[i].chance) { break; }
		[heap[parent], heap[i]] = [heap[i], heap[parent]];
		i = parent;
	}
}
/** @param {Node[]} heap @returns {Node} */
function pop(heap) {
	const top = heap[0];
	const last = /** @type {Node} */ (heap.pop());
	if (heap.length > 0) {
		heap[0] = last;
		for (let i = 0; ;) {
			let child = 2 * i + 1;
			if (child >= heap.length) { break; }
			if (child + 1 < heap.length && heap[child + 1].chance > heap[child].chance) { child++; }
			if (heap[i].chance >= heap[child].chance) { break; }
			[heap[i], heap[child]] = [heap[child], heap[i]];
			i = child;
		}
	}
	return top;
}

if (!isMainThread) {
	// A worker: search each position it is sent ({ history, depth, exact }), answering with its turns, best first
	// (one for each canonicalKey after it). Only the first `exact` scores are exact.
	parentPort?.on("message", ({ history, depth, exact }) => {
		const start = performance.now();
		const job = new SearchJob(new Searcher(), replay(history), { depth, randomness: 0, quiescence: QUIESCENCE, exact }, () => 0.5);
		while (job.step(Infinity) === undefined) { /* until done */ }
		/** @type {Map<number, Found>} */
		const turns = new Map();
		let exactTurns = Infinity; // (fewer than `exact` once mirror images are merged)
		job.scored.forEach(({ turn, score }, i) => {
			const key = canonicalKey(turn.after);
			if (!turns.has(key)) { turns.set(key, { key, move: turn.move, score: Math.round(score) }); }
			if (i == exact - 1) { exactTurns = turns.size; }
		});
		parentPort?.postMessage({ turns: [...turns.values()], exactTurns: Math.min(exactTurns, turns.size), nodes: job.nodes, ms: performance.now() - start });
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

	/** @type {import("../src/engine/ai/book.js").BookData} */
	const data = structuredClone((await import(new URL("../src/engine/ai/book-data.js", import.meta.url).href)).default);
	if (Object.keys(data.positions).length > 0 && (data.depth != depth || data.exact != exact)) {
		console.log("the book is depth " + data.depth + ", exact " + data.exact + ": carrying on with those");
		({ depth, exact } = data);
	}
	data.depth = depth;
	data.exact = exact;
	const replies = (data.replies ??= {});
	const text = key => key.toString(36);

	// The turns found from each position searched in this run or worked out from the book, to walk through it: those
	// of the computer's positions with a move for each book turn, the opponent's with every turn and its weight
	/** @type {Map<number, Found[]>} */
	const ourTurns = new Map();
	/** @type {Map<number, { turns: Found[], weights: number[] }>} */
	const theirTurns = new Map();
	const over = new Set(); // positions where the game is over
	const busy = new Set();

	const root = createInitialState();
	applyMove(root, blankMove());
	const after = (state, move) => {
		const s = cloneState(state());
		if (!applyMove(s, move).ok) { throw new Error("book turn didn't play"); }
		return s;
	};
	// The turns the book has from a position of the computer's, with their moves
	const bookTurns = (key, state) => {
		let turns = ourTurns.get(key);
		if (!turns) {
			const wantedKeys = new Set(data.positions[text(key)].split(",").map(t => parseInt(t.split(":")[0], 36)));
			turns = [];
			for (const turn of legalTurns(state(), { potentialChecks: false, results: false })) {
				const k = canonicalKey(turn.after);
				if (wantedKeys.delete(k)) { turns.push({ key: k, move: turn.move, score: 0 }); }
			}
			ourTurns.set(key, turns);
		}
		return turns;
	};

	// The likeliest position to work on next: walk through the book from the root, likeliest first, for the computer
	// as each side, until one comes up that has no answer (ours) or whose turns aren't ranked (the opponent's).
	// (From the start each time, as each search can change which turns the computer would play.)
	/** @returns {Node | null} */
	const next = () => {
		const book = readBook(data);
		const done = new Set();
		/** @type {Node[]} */
		const heap = [true, false].map(ours => ({ key: canonicalKey(root), chance: 0.5, ply: 0, ours, state: () => root }));
		while (heap.length > 0) {
			const node = pop(heap);
			const id = node.key + (node.ours ? "+" : "-");
			if (done.has(id) || node.ply >= maxPly || over.has(node.key)) { continue; }
			done.add(id);
			/** @type {{ key: number, move: Move, share: number }[]} */
			let children;
			if (node.ours) {
				const scored = book.positions.get(node.key);
				if (!scored) {
					if (busy.has(id)) { continue; }
					return node;
				}
				const best = Math.max(...scored.map(t => t.score));
				const played = new Set(scored.filter(t => t.score >= best - BOOK_MARGIN).map(t => t.key));
				children = bookTurns(node.key, node.state).filter(t => played.has(t.key))
					.map(t => ({ ...t, share: 1 / played.size }));
			} else {
				const ranked = theirTurns.get(node.key);
				if (!ranked) {
					if (busy.has(id)) { continue; }
					return node;
				}
				children = ranked.turns.map((t, i) => ({ ...t, share: ranked.weights[i] }));
			}
			for (const child of children) {
				/** @type {GameState | null} */
				let state = null; // (worked out only if it's needed)
				push(heap, { key: child.key, chance: node.chance * child.share, ply: node.ply + 1, ours: !node.ours,
					state: () => state ??= after(node.state, child.move) });
			}
		}
		return null;
	};

	const write = () => {
		// Which of the opponent's replies the book has an answer to, for readBook
		for (const [key, { turns }] of theirTurns) {
			const answered = turns.filter(t => data.positions[text(t.key)]).map(t => text(t.key));
			if (answered.length > 0) { replies[text(key)] = answered.sort().join(","); }
		}
		const section = entries => "{\n" + Object.entries(entries).sort(([a], [b]) => a < b ? -1 : 1)
			.map(([key, value]) => JSON.stringify(key) + ": " + JSON.stringify(value) + ",\n").join("") + "}";
		writeFileSync(BOOK_FILE + ".tmp", "// The opening book (see book.js), written by tools/build-book.js: don't edit by hand.\n"
			+ "export default { depth: " + depth + ", exact: " + exact + ", positions: " + section(data.positions)
			+ ", replies: " + section(replies) + " };\n");
		renameSync(BOOK_FILE + ".tmp", BOOK_FILE);
	};

	console.log("book: " + Object.keys(data.positions).length + " positions; " + wanted + " more, depth " + depth
		+ ", exact " + exact + ", " + workers + " workers");
	let started = 0, finished = 0;
	/** @type {(() => void)[]} */
	let waiting = []; // workers with nothing to do until another's result opens up more positions
	const work = async worker => {
		while (true) {
			const node = finished < wanted ? next() : null;
			if (node === null && finished < wanted && busy.size > 0) {
				await new Promise(resolve => waiting.push(() => resolve(undefined)));
				continue;
			}
			if (node === null || (node.ours && started >= wanted)) { break; }
			const id = node.key + (node.ours ? "+" : "-");
			busy.add(id);
			if (node.ours) { started++; }
			const { turns, exactTurns, nodes, ms } = await new Promise(resolve => { // (an error in a worker ends the run)
				worker.once("message", resolve);
				worker.postMessage({ history: node.state().history, ...(node.ours ? { depth, exact } : RANK) });
			});
			busy.delete(id);
			if (turns.length == 0) {
				over.add(node.key);
			} else if (!node.ours) {
				theirTurns.set(node.key, { turns, weights: replyWeights(turns) });
			} else {
				const kept = turns.slice(0, exactTurns);
				data.positions[text(node.key)] = kept.map(t => text(t.key) + ":" + t.score).join(",");
				ourTurns.set(node.key, kept);
			}
			waiting.forEach(wake => wake());
			waiting = [];
			if (!node.ours) { continue; }
			finished++;
			write();
			console.log(finished + "/" + wanted + ": ply " + node.ply + ", chance " + node.chance.toExponential(2) + ", "
				+ nodes + " positions in " + (ms / 1000).toFixed(1) + " s; best " + turns[0]?.score);
		}
		await worker.terminate();
	};
	await Promise.all(Array.from({ length: workers }, () => work(new Worker(new URL(import.meta.url)))));
}
