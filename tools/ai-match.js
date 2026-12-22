// Games between two computer opponent levels, swapping colours each game, to see how they compare.
//   node tools/ai-match.js medium easy 6
//   node tools/ai-match.js hard medium 6 30000   (Hard on a budget of 30000 positions a turn instead of 3 s: the
//                                                same games every time, whatever else the computer is doing)
// Each pair of games (colours swapped) starts from its own opening: OPENING_PLIES random turns from the opening book
// into a position it scores within EVEN of level, so that the levels decide the games, not the opening. A level that
// plays from the book itself (expert) starts from the beginning instead, or its book would be skipped.
// A game still going after MAX_PLIES is scored by the evaluation (a side ahead by more than a minor piece wins).

import { createInitialState, cloneState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { Searcher, LEVELS } from "../src/engine/ai/search.js";
import { evaluate } from "../src/engine/ai/evaluate.js";
import { loadBook, canonicalKey } from "../src/engine/ai/book.js";
import { legalTurns, blankMove } from "../src/engine/turns.js";

const [levelA = "medium", levelB = "easy", gamesText = "4", nodesText] = process.argv.slice(2);
// A level as searched: a timed one on the positions budget instead, if one is given
const levelOf = name => nodesText && LEVELS[name].timeMs !== undefined
	? { ...LEVELS[name], timeMs: undefined, nodes: Number(nodesText) } : name;
const MAX_PLIES = 160;
const ADJUDICATE = 300;
const OPENING_PLIES = 3;
const EVEN = 50;
const book = await loadBook(); // (for levels that play from it: expert)

let seed = 1;
const rng = () => {
	seed = (seed + 0x6D2B79F5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// A random even opening: the state after it, never the same one twice (while there are more)
const usedOpenings = new Set();
function evenOpening() {
	for (let attempt = 0; attempt < 1000; attempt++) {
		let state = createInitialState();
		applyMove(state, blankMove()); // Black's pass on move 0
		let score = Infinity;
		for (let ply = 0; ply < OPENING_PLIES; ply++) {
			const turns = new Map(book.positions.get(canonicalKey(state))?.map(t => [t.key, t.score]));
			const known = legalTurns(state, { potentialChecks: false }).filter(t => turns.has(canonicalKey(t.after)));
			if (known.length == 0) { score = Infinity; break; }
			state = known[Math.floor(rng() * known.length)].after;
			score = turns.get(canonicalKey(state)) ?? Infinity;
		}
		const key = canonicalKey(state);
		if (Math.abs(score) > EVEN || usedOpenings.has(key)) { continue; }
		usedOpenings.add(key);
		return state;
	}
	throw new Error("the book has no more even openings");
}
const fromBook = !LEVELS[levelA].book && !LEVELS[levelB].book;
let opening = createInitialState();

const tally = { [levelA]: 0, [levelB]: 0, draw: 0 };
for (let game = 0; game < Number(gamesText); game++) {
	const white = game % 2 == 0 ? levelA : levelB;
	const black = game % 2 == 0 ? levelB : levelA;
	const players = { w: { level: levelOf(white), searcher: new Searcher(), ms: 0 }, b: { level: levelOf(black), searcher: new Searcher(), ms: 0 } };
	players.w.searcher.book = players.b.searcher.book = book;
	if (fromBook && game % 2 == 0) { opening = evenOpening(); }
	const state = cloneState(opening);
	let ply = 0;
	for (; ply < MAX_PLIES && state.result === null; ply++) {
		const player = players[state.turnColor];
		const choice = player.searcher.chooseTurn(state, player.level, rng);
		if (choice === null) { break; }
		player.ms += choice.ms;
		const result = applyMove(state, choice.move);
		if (!result.ok) { throw new Error("illegal turn " + JSON.stringify(choice.move) + ": " + result.error); }
	}
	let winner;
	if (state.result == "checkmate" || state.result == "resigned") {
		winner = state.turnColor == "w" ? black : white; // the side to move has lost
	} else if (state.result == "stalemate") {
		winner = "draw";
	} else {
		const score = evaluate(state) * (state.turnColor == "w" ? 1 : -1); // for White
		winner = score > ADJUDICATE ? white : score < -ADJUDICATE ? black : "draw";
	}
	tally[winner]++;
	console.log("game " + (game + 1) + ": " + white + " (White) v " + black + " (Black): " + (state.result ?? "unfinished")
		+ " after " + ply + " plies, " + (winner == "draw" ? "drawn" : winner + " wins")
		+ "; average ms a turn: " + white + " " + Math.round(players.w.ms / Math.ceil(ply / 2))
		+ ", " + black + " " + Math.round(players.b.ms / Math.ceil(ply / 2)));
}
console.log(tally);
