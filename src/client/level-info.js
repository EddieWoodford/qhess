"use strict";

// The levels (search.js LEVELS), in the slider's order, weakest first: the name (for fun, a quantum physicist's, roughly
// the better known the stronger), the Elo rating (from the games in tools/level-results: tools/ai-match.js report; the
// first is 0), and what it does: notes, for the player choosing one, can compare it with the others, as they can be read
// there too. By the board (players-view.js) they can't, so what is said there mentions no other level: playing (the notes, if it
// isn't given), or where that doesn't fit, brief: the most telling first, as only that may fit
const WEAKER_NOTE = "Otherwise plays like ";
/** @type {Record<string, { name: string, elo: number, brief: string[], notes: string[], playing?: string[] }>} */
const LEVEL_INFO = {
	random: { name: "Goudsmit", elo: 0,
		brief: ["Plays random moves."],
		notes: [
		"Plays any legal move, chosen at random.",
		"Doesn't look ahead, or mind losing pieces.",
	] },
	easy: { name: "Wigner", elo: 176,
		brief: ["Looks only at its own next move.", "Often errs, by up to about 1½ pawns."],
		notes: [
		"Looks only at its own next move, not at your reply.",
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
	] },
	"easy-50": { name: "Wu", elo: 246,
		brief: ["Looks only at its own next move.", "Often errs, by up to about half a pawn."],
		notes: [
		"Often plays a move that isn't its best, but only by up to about half a pawn.",
		WEAKER_NOTE + "Wigner.",
		], playing: [
		"Looks only at its own next move, not at your reply.",
		"Often plays a move that isn't its best, but only by up to about half a pawn.",
	] },
	"medium-400": { name: "Born", elo: 497,
		brief: ["Looks as far as your reply.", "Often errs, by up to about 4 pawns."],
		notes: [
		"Often plays a move that isn't its best, by up to about 4 pawns.",
		WEAKER_NOTE + "Pauli.",
		], playing: [
		"Looks at its next move and your reply.",
		"Often plays a move that isn't its best, by up to about 4 pawns.",
		"Doesn't follow a series of captures to its end, so it can misjudge a trade.",
	] },
	"medium-150": { name: "de Broglie", elo: 865,
		brief: ["Looks as far as your reply.", "Often errs, by up to about 1½ pawns."],
		notes: [
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
		WEAKER_NOTE + "Pauli.",
		], playing: [
		"Looks at its next move and your reply.",
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
		"Doesn't follow a series of captures to its end, so it can misjudge a trade.",
	] },
	medium: { name: "Pauli", elo: 1066,
		brief: ["Looks as far as your reply.", "It can misjudge a trade."],
		notes: [
		"Looks at its next move and your reply.",
		"Always plays the best move it finds.",
		"Doesn't follow a series of captures to its end, so it can misjudge a trade.",
	] },
	"hard-3k": { name: "Dirac", elo: 1321,
		brief: ["Answers almost at once.", "Likes having pieces known to be strong."],
		notes: [
		"Does under a fiftieth of Heisenberg's thinking: it answers almost at once.",
		WEAKER_NOTE + "Heisenberg.",
		], playing: [
		"Does very little thinking: it answers almost at once.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	"hard-12k": { name: "Planck", elo: 1450,
		brief: ["Thinks well under a second a move.", "Likes having pieces known to be strong."],
		notes: [
		"Does about a seventeenth of Heisenberg's thinking: well under a second a move.",
		WEAKER_NOTE + "Heisenberg.",
		], playing: [
		"Does a little thinking: well under a second a move.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	"hard-35k": { name: "Bohr", elo: 1610,
		brief: ["Thinks under a second a move.", "Likes having pieces known to be strong."],
		notes: [
		"Does about a sixth of Heisenberg's thinking: under a second a move on an ordinary laptop.",
		WEAKER_NOTE + "Heisenberg.",
		], playing: [
		"Thinks for under a second a move on an ordinary laptop.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	"hard-80k": { name: "Feynman", elo: 1960,
		brief: ["Thinks 1 or 2 seconds a move.", "Likes having pieces known to be strong."],
		notes: [
		"Does less than half of Heisenberg's thinking: 1 or 2 seconds a move on an ordinary laptop.",
		WEAKER_NOTE + "Heisenberg.",
		], playing: [
		"Thinks for 1 or 2 seconds a move on an ordinary laptop.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	hard: { name: "Heisenberg", elo: 2135,
		brief: ["Thinks 3 or 4 seconds a move.", "Likes having pieces known to be strong."],
		notes: [
		"Does a set amount of thinking a move, starting on your turn: 3 or 4 seconds on an ordinary laptop.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	"expert-140k": { name: "Schrödinger", elo: 2378,
		brief: ["Opening book, then 2 or 3 s a move.", "Avoids giving away what its pieces are."],
		notes: [
		"Does less than half of Einstein's thinking: 2 or 3 seconds a move on an ordinary laptop.",
		WEAKER_NOTE + "Einstein, with its opening book.",
		], playing: [
		"Plays its first moves from an opening book worked out beforehand.",
		"Then thinks for 2 or 3 seconds a move on an ordinary laptop, looking as many moves ahead as that allows.",
		"Keeps its options open: it avoids giving away what its pieces are.",
	] },
	expert: { name: "Einstein", elo: 2505,
		brief: ["Opening book, then deep thinking.", "Avoids giving away what its pieces are."],
		notes: [
		"Plays its first moves from an opening book worked out beforehand.",
		"Then does nearly twice as much thinking as Heisenberg, starting on your turn.",
		"Looks ahead as Heisenberg does, but keeps its options open: it avoids giving away what its pieces are.",
		], playing: [
		"Plays its first moves from an opening book worked out beforehand.",
		"Then thinks deeply, starting on your turn, and looks as many moves ahead as that allows.",
		"Keeps its options open: it avoids giving away what its pieces are.",
	] },
};
/** @param {string} level */
const levelName = level => LEVEL_INFO[level]?.name ?? level;

export { LEVEL_INFO, levelName };
