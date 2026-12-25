// A tournament between the computer opponent's levels (search.js LEVELS), as in a real game: the start position,
// Expert's opening book, each level's own work limit, searching in slices as the page does.
//   node tools/ai-match.js play OUT.jsonl HOURS [BOTS]     every pair; BOTS: with commas between (default: the levels)
//   node tools/ai-match.js ladder OUT.jsonl HOURS [BOTS]   only those near each other in LADDER (default: all of it)
//   node tools/ai-match.js report OUT.jsonl                the results as a matrix, and Elo ratings (elo.js)
// Both go in rounds, each of every pair twice (swapping colours), two games at a time, and adds a line per game to
// OUT.jsonl. It carries on from what the file has, and stops after HOURS: the games then in progress are dropped, and
// played again next time (the same, as every game has its own random numbers and nothing goes by the clock).
// Not as in a real game: no thinking on the opponent's turn, as it makes the answer sooner, not better (player.js);
// and a game still going after MAX_PLIES is stopped, as a draw (counted apart, too).

import fs from "node:fs";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { createInitialState, getPieces } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { Searcher, SearchJob, LEVELS } from "../src/engine/ai/search.js";
import { SLICE_WORK } from "../src/engine/ai/player.js";
import { lostValue } from "../src/engine/ai/evaluate.js";
import { loadBook } from "../src/engine/ai/book.js";
import { eloRatings } from "./elo.js";

const MAX_PLIES = 300;
const WORKERS = 2;

// The levels, and bots only for measuring them: a level that always beats another shows only that the gap is big, so
// these stand in between, close enough to take points from each other. (Add new ones at the end: a bot's place
// here goes into its games' random numbers.)
/** @type {typeof LEVELS} */
const BOTS = {
	...LEVELS,
	"easy-50": { ...LEVELS.easy, randomness: 50 },
	"medium-400": { ...LEVELS.medium, randomness: 400 },
	"medium-150": { ...LEVELS.medium, randomness: 150 },
	"hard-3k": { ...LEVELS.hard, work: 3000 },
	"hard-12k": { ...LEVELS.hard, work: 12000 },
	"hard-35k": { ...LEVELS.hard, work: 35000 },
	"hard-80k": { ...LEVELS.hard, work: 80000 },
	"expert-140k": { ...LEVELS.expert, work: 140000 },
};
// All of them, weakest first (about: it only decides who plays whom), and how far apart a pair may be
const LADDER = ["random", "easy", "easy-50", "medium-400", "medium-150", "medium", "hard-3k", "hard-12k", "hard-35k",
	"hard-80k", "hard", "expert-140k", "expert"];
const LADDER_REACH = 2;

/** @typedef {{ round: number, white: string, black: string }} Game */
const keyOf = ({ round, white, black }) => [round, white, black].join();

// Seeded random numbers
function random(seed) {
	return () => {
		seed = (seed + 0x6D2B79F5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** @param {Game} game @param {import("../src/engine/ai/book.js").Book} book */
function play({ round, white, black }, book) {
	const names = Object.keys(BOTS);
	const rng = random(round * 10000 + names.indexOf(white) * 100 + names.indexOf(black));
	const side = level => ({ level, searcher: new Searcher(), ms: 0, turns: 0, slowest: 0 });
	const players = { w: side(white), b: side(black) };
	players.w.searcher.book = players.b.searcher.book = book;
	const state = createInitialState();
	let ply = 0;
	for (; ply < MAX_PLIES && state.result === null; ply++) {
		const player = players[state.turnColor];
		const start = performance.now();
		const job = new SearchJob(player.searcher, state, BOTS[player.level], rng);
		let choice;
		while ((choice = job.step(SLICE_WORK)) === undefined) { /* until done */ }
		if (choice === null) { break; }
		const ms = performance.now() - start;
		if (!choice.book && ply > 0) {
			player.ms += ms;
			player.turns++;
			player.slowest = Math.max(player.slowest, ms);
		}
		const result = applyMove(state, choice.move);
		if (!result.ok) { throw new Error("illegal turn " + JSON.stringify(choice.move) + ": " + result.error); }
	}
	// White's score. Mated: the side to move has lost.
	const score = state.result == "checkmate" ? (state.turnColor == "w" ? 0 : 1) : 0.5;
	const times = p => ({ ms: Math.round(p.ms / Math.max(1, p.turns)), slowest: Math.round(p.slowest) });
	return { round, white, black, score, end: state.result ?? "unfinished", plies: ply,
		lead: Math.round(lostValue(getPieces(state, "b")) - lostValue(getPieces(state, "w"))), // White's, in material
		w: times(players.w), b: times(players.b), history: state.history.trim().split(/\r?\n/) };
}

function readGames(file) {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(line => line.trim()).map(line => JSON.parse(line)) : [];
}

// reach: how far apart in `bots` a pair may be
/** @param {string} file @param {number} hours @param {string[]} bots @param {number} reach */
function tournament(file, hours, bots, reach) {
	const done = new Set(readGames(file).map(keyOf));
	/** @returns {Generator<Game>} */
	function* games() {
		for (let round = 1; ; round++) {
			for (let i = bots.length - 1; i > 0; i--) {
				for (let j = i - 1; j >= Math.max(0, i - reach); j--) {
					yield { round, white: bots[i], black: bots[j] };
					yield { round, white: bots[j], black: bots[i] };
				}
			}
		}
	}
	const queue = games();
	const next = () => {
		for (;;) {
			const game = /** @type {Game} */ (queue.next().value);
			if (!done.has(keyOf(game))) { return game; }
		}
	};
	const workers = Array.from({ length: WORKERS }, () => {
		const worker = new Worker(new URL(import.meta.url));
		worker.on("message", result => {
			fs.appendFileSync(file, JSON.stringify(result) + "\n");
			worker.postMessage(next());
		});
		worker.on("error", err => { throw err; });
		worker.postMessage(next());
		return worker;
	});
	setTimeout(() => {
		for (const worker of workers) { worker.terminate(); }
	}, hours * 3600 * 1000);
}

/** @param {string} file */
function report(file) {
	const games = readGames(file);
	const bots = LADDER.filter(name => games.some(g => g.white == name || g.black == name));
	const levels = bots.filter(name => name in LEVELS); // (the matrix is only of these)
	const title = name => name[0].toUpperCase() + name.slice(1);
	const row = cells => console.log("| " + cells.join(" | ") + " |");
	// a's results against b (null: against everyone)
	const results = (a, b) => {
		const r = { win: 0, loss: 0, draw: 0, n: 0 };
		for (const g of games) {
			if (!(g.white == a && (b === null || g.black == b)) && !(g.black == a && (b === null || g.white == b))) { continue; }
			const score = g.white == a ? g.score : 1 - g.score;
			r[score == 1 ? "win" : score == 0 ? "loss" : "draw"]++;
			r.n++;
		}
		return r;
	};
	const percent = r => r.n ? Math.round(100 * (r.win + r.draw / 2) / r.n) + "%" : "";
	console.log(games.length + " games. The levels against each other: each row's wins-losses-draws against the column, and its score (a draw is half):\n");
	row(["", ...levels.map(title), "All games"]);
	row(Array(levels.length + 2).fill("---"));
	for (const a of levels) {
		row(["**" + title(a) + "**", ...[...levels, null].map(b => {
			const r = results(a, b);
			return a == b || !r.n ? "–" : r.win + "-" + r.loss + "-" + r.draw + " (" + percent(r) + ")";
		})]);
	}
	console.log("\nElo ratings, " + title(bots[0]) + " being 0:\n");
	row(["", "Elo", "95% margin", "Games"]);
	row(Array(4).fill("---"));
	const ratings = eloRatings(games, bots);
	for (const { name, elo, margin, games: played, measured } of ratings) {
		row(["**" + title(name) + "**", Math.round(elo) + (measured ? "" : "?"), measured ? "±" + Math.round(margin) : "–", played]);
	}
	if (ratings.some(r => !r.measured)) {
		console.log("\n?: only a rough guess, as it rests on a clean sweep, which could mean a gap of any size");
	}
	const white = games.reduce((sum, g) => sum + g.score, 0) / games.length;
	console.log("\nWhite scored " + Math.round(100 * white) + "%. Ends: "
		+ [...new Set(games.map(g => g.end))].map(end => end + " " + games.filter(g => g.end == end).length).join(", ")
		+ ". Average length " + Math.round(games.reduce((sum, g) => sum + g.plies, 0) / games.length) + " plies.");
	const stopped = games.filter(g => g.end == "unfinished");
	if (stopped.length) {
		console.log("Unfinished after " + MAX_PLIES + " plies (White v Black, White's lead in pawns): "
			+ stopped.map(g => g.white + " v " + g.black + " " + (g.lead / 100).toFixed(1)).join(", "));
	}
	for (const name of bots) {
		const sides = games.flatMap(g => [...(g.white == name ? [g.w] : []), ...(g.black == name ? [g.b] : [])]);
		console.log(title(name) + ": " + (sides.reduce((sum, s) => sum + s.ms, 0) / sides.length / 1000).toFixed(2)
			+ " s a turn on average, the slowest " + (Math.max(...sides.map(s => s.slowest)) / 1000).toFixed(1) + " s");
	}
	const histories = new Set(games.map(g => g.history.join()));
	if (histories.size < games.length) { console.log(games.length - histories.size + " games were the same as another"); }
}

if (!isMainThread) {
	const book = await loadBook();
	parentPort?.on("message", game => parentPort?.postMessage(play(game, book)));
} else {
	const [mode, file, hours, names] = process.argv.slice(2);
	if ((mode == "play" || mode == "ladder") && file && Number(hours) > 0) {
		const bots = names?.split(",") ?? (mode == "ladder" ? LADDER : Object.keys(LEVELS));
		for (const name of bots) { if (!BOTS[name]) { throw new Error("no bot " + name); } }
		tournament(file, Number(hours), bots, mode == "ladder" ? LADDER_REACH : Infinity);
	} else if (mode == "report" && file) {
		report(file);
	} else {
		console.log("node tools/ai-match.js play (or ladder) OUT.jsonl HOURS [BOTS], or report OUT.jsonl");
	}
}
