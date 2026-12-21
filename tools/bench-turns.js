// How fast the engine lists every legal turn (src/engine/turns.js legalTurns), over the positions of the example
// games: the number to watch when changing the engine, as the computer opponent's search depth depends on it.
// Potential checks are listed only in "late" positions (the opponent has at most 3 possible kings, or at most 6
// pieces are on the board), as the computer opponent will declare them; and without working out whether each turn
// ends the game (results: false), as its search does.
//   node tools/bench-turns.js

import { createInitialState, getPieces, oppColor } from "../src/engine/state.js";
import { applyMove } from "../src/engine/game.js";
import { legalTurns } from "../src/engine/turns.js";
import { exampleGames, moveFromLine } from "../tests/node/helpers.js";

const isLate = state => {
	const possibleKings = getPieces(state, oppColor(state.turnColor))
		.filter(p => p.captured == -1 && p.waves().includes("K")).length;
	const onBoard = [...state.pieces.w, ...state.pieces.b].filter(p => p.captured == -1).length;
	return possibleKings <= 3 || onBoard <= 6;
};

/** @type {Record<string, { turns: number, ms: number }[]>} */
const groups = { "early, without potential checks": [], "late, with potential checks": [] };
for (const game of exampleGames()) {
	const state = createInitialState();
	for (const line of game.lines) {
		const late = isLate(state);
		const start = performance.now();
		const turns = legalTurns(state, { potentialChecks: late, results: false }).length;
		groups[late ? "late, with potential checks" : "early, without potential checks"].push({ turns, ms: performance.now() - start });
		applyMove(state, moveFromLine(line));
	}
}
for (const [name, list] of Object.entries(groups)) {
	const turns = list.reduce((sum, p) => sum + p.turns, 0);
	const ms = list.reduce((sum, p) => sum + p.ms, 0);
	console.log(name + ": " + list.length + " positions, " + (turns / list.length).toFixed(1) + " turns each (most "
		+ Math.max(...list.map(p => p.turns)) + "), " + (ms / list.length).toFixed(1) + " ms a position, "
		+ Math.round(turns / ms * 1000) + " turns/s");
}
