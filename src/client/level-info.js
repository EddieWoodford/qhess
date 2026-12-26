"use strict";

// The levels (search.js LEVELS), in the slider's order, weakest first: the name, the Elo rating (from the games in
// tools/level-results: tools/ai-match.js report; Random is 0), and what it does, for the player choosing one
const WEAKER_NOTE = "Otherwise plays like ";
/** @type {Record<string, { name: string, elo: number, notes: string[] }>} */
const LEVEL_INFO = {
	random: { name: "Random", elo: 0, notes: [
		"Plays any legal move, chosen at random.",
		"Doesn't look ahead, or mind losing pieces.",
	] },
	easy: { name: "Easy", elo: 158, notes: [
		"Looks only at its own next move, not at your reply.",
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
	] },
	"easy-50": { name: "Easy-50", elo: 245, notes: [
		"Often plays a move that isn't its best, but only by up to about half a pawn.",
		WEAKER_NOTE + "Easy.",
	] },
	"medium-400": { name: "Medium-400", elo: 468, notes: [
		"Often plays a move that isn't its best, by up to about 4 pawns.",
		WEAKER_NOTE + "Medium.",
	] },
	"medium-150": { name: "Medium-150", elo: 807, notes: [
		"Often plays a move that isn't its best, by up to about 1½ pawns.",
		WEAKER_NOTE + "Medium.",
	] },
	medium: { name: "Medium", elo: 1018, notes: [
		"Looks at its next move and your reply.",
		"Always plays the best move it finds.",
		"Doesn't follow a series of captures to its end, so it can misjudge a trade.",
	] },
	"hard-3k": { name: "Hard-3k", elo: 1264, notes: [
		"Does under a fiftieth of Hard's thinking: it answers almost at once.",
		WEAKER_NOTE + "Hard.",
	] },
	"hard-12k": { name: "Hard-12k", elo: 1383, notes: [
		"Does about a seventeenth of Hard's thinking: well under a second a move.",
		WEAKER_NOTE + "Hard.",
	] },
	"hard-35k": { name: "Hard-35k", elo: 1536, notes: [
		"Does about a sixth of Hard's thinking: under a second a move on an ordinary laptop.",
		WEAKER_NOTE + "Hard.",
	] },
	"hard-80k": { name: "Hard-80k", elo: 1898, notes: [
		"Does less than half of Hard's thinking: 1 or 2 seconds a move on an ordinary laptop.",
		WEAKER_NOTE + "Hard.",
	] },
	hard: { name: "Hard", elo: 2063, notes: [
		"Does a set amount of thinking a move, starting on your turn: 3 or 4 seconds on an ordinary laptop.",
		"Looks as many moves ahead as that allows, and follows captures further.",
		"Likes having pieces that are known to be strong.",
	] },
	"expert-140k": { name: "Expert-140k", elo: 2275, notes: [
		"Does less than half of Expert's thinking: 2 or 3 seconds a move on an ordinary laptop.",
		WEAKER_NOTE + "Expert, with its opening book.",
	] },
	expert: { name: "Expert", elo: 2370, notes: [
		"Plays its first moves from an opening book worked out beforehand.",
		"Then does nearly twice as much thinking as Hard, starting on your turn.",
		"Looks ahead as Hard does, but keeps its options open: it avoids giving away what its pieces are.",
	] },
};
/** @param {string} level */
const levelName = level => LEVEL_INFO[level]?.name ?? level;

export { LEVEL_INFO, levelName };
