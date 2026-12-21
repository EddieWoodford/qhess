// Games between two computer opponent levels, swapping colours each game, to see how they compare.
//   node tools/ai-match.js medium easy 6
// A game still going after MAX_PLIES is scored by the evaluation (a side ahead by more than a minor piece wins).

import { createInitialState } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { Searcher } from "../src/engine/ai/search.js";
import { evaluate } from "../src/engine/ai/evaluate.js";

const [levelA = "medium", levelB = "easy", gamesText = "4"] = process.argv.slice(2);
const MAX_PLIES = 160;
const ADJUDICATE = 300;

let seed = 1;
const rng = () => {
	seed = (seed + 0x6D2B79F5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const tally = { [levelA]: 0, [levelB]: 0, draw: 0 };
for (let game = 0; game < Number(gamesText); game++) {
	const white = game % 2 == 0 ? levelA : levelB;
	const black = game % 2 == 0 ? levelB : levelA;
	const players = { w: { level: white, searcher: new Searcher(), ms: 0 }, b: { level: black, searcher: new Searcher(), ms: 0 } };
	const state = createInitialState();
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
