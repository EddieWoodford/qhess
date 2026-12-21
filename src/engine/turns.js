"use strict";

// Every legal turn for the side to move, for the computer opponent and the tests. Pure functions of the game
// state; no page code.

import { cloneState, getPieces } from "./state.js";
import { applyMove, startMove, declareNotAKing, choosePCKing, addPCAttacker } from "./game.js";
import { getMoveDestinations } from "./castling.js";
import { findPotentialKings, findPCAttackers } from "./check.js";
import { positionKey } from "./position-hash.js";

const PAWN_BITS = 0xFF;

// Could `piece` (not captured) promote with its next move: it could be a pawn, on the rank before the far one?
/** @param {import("./piece.js").Piece} piece */
function onePromotionAway(piece) {
	return (piece.activeBits() & PAWN_BITS) != 0 && piece.r == (piece.color == "w" ? 1 : 6);
}
/** @typedef {import("./state.js").GameState} GameState */
/** @typedef {import("../shared/protocol.js").Move} Move */
/** @typedef {{ move: Move, after: GameState, key: number }} Turn */

/** @returns {Move} */
const blankMove = () => ({ notAKing: null, from: null, to: null, enPassant: false, promotion: false, castle: false,
	pcKing: null, pcAttackers: [], resign: false });

// The questions startMove asks, and the move field each answers
const ANSWER_FIELDS = { "En passant?": "enPassant", "Promote Pawn?": "promotion", "Castle?": "castle" };

// Every legal turn for the side to move, as { move, after, key }: the move as applyMove takes it, the state after
// it, and that state's positionKey. Each turn reaches a different position (turns that reach the same one are
// listed once). Includes declaring "Not a King" first when the side to move is in potential check, and Black's
// move 0 (a pass). Never resigning. [] once the game is over.
// options.potentialChecks (default true): also the turns that declare a potential check, on each possible king,
// once with every attacker that can be added (in board order, skipping any an earlier one ruled out) and once
// with each attacker alone. "all": only the one with every attacker. false: none.
// options.results (default true): false leaves out of each `after` whether the game is then over (result stays
// null, a mate is written "+"; see game.js endTurn), which is much faster. For a search: a position after which
// legalTurns lists nothing is the end of the game (gameResult says which).
// options.capturesOnly (default false): only the moves onto an opponent's piece (not en passant), with no
// potential checks and no move 0; or a square ([r, c]): only the captures onto it. For a search's quiescence,
// which plays out the recaptures on a square.
// options.capturesFirst (default false): the captures (onto an opponent's piece) before the rest.
// options.promotionsOnly (default false): only the moves onto an empty square of the far rank by pieces that could
// be pawns (with and without promoting, as asked), with no potential checks and no move 0. For a search's
// quiescence, alongside capturesOnly.
// options.movers (default all): only the moves of the pieces on these squares (r * 8 + c), for a caller that knows
// which can reach where. With capturesOnly a square, each of them must be able to move onto it (its destinations
// aren't worked out again).
/** @typedef {{ potentialChecks?: boolean | "all", results?: boolean, capturesOnly?: boolean | number[], capturesFirst?: boolean, promotionsOnly?: boolean, movers?: Set<number> }} TurnOptions */
/** @param {GameState} state @param {TurnOptions} [options] @returns {Turn[]} */
function legalTurns(state, options = {}) {
	return [...eachLegalTurn(state, options)];
}

// legalTurns one turn at a time, each worked out only when it is asked for: a search that stops at the first good
// enough turn needn't play the rest. skip: positionKeys not to give (turns already tried).
/** @param {GameState} state @param {TurnOptions} [options] @param {Set<number>} [skip] @returns {Generator<Turn>} */
function* eachLegalTurn(state, { potentialChecks = true, results = true, capturesOnly = false, capturesFirst = false,
	promotionsOnly = false, movers } = {},
	skip = new Set()) {
	if (state.result || ((capturesOnly || promotionsOnly) && state.turnNumber == 0)) { return; }
	if (capturesOnly || promotionsOnly) { potentialChecks = false; }
	const seen = new Set(skip);
	// Each pass lists the moves onto the squares it says: "captures", "quiet" (empty squares), "all", or one square
	/** @type {("captures" | "quiet" | "all" | "promotions" | number[])[]} */
	const passes = promotionsOnly ? ["promotions"] : capturesOnly === true ? ["captures"] : capturesOnly ? [capturesOnly]
		: capturesFirst ? ["captures", "quiet"] : ["all"];
	const inPotentialCheck = state.pcColor == state.turnColor && state.pcKing >= 0;
	for (const pass of passes) {
		for (const declare of inPotentialCheck ? [false, true] : [false]) {
			const start = cloneState(state);
			/** @type {Move} */
			const base = blankMove();
			if (declare) {
				const result = declareNotAKing(start);
				if (!result.ok) { continue; }
				base.notAKing = result.square ?? null;
			}
			const moves = state.turnNumber == 0 ? (pass == passes[0] ? [{ move: base, after: null }] : [])
				: pieceMoves(state, start, base, results, pass, movers);
			for (const { move, after } of moves) {
				const played = after ?? cloneState(state);
				if (after === null && !applyMove(played, move, { result: results }).ok) { continue; }
				const key = positionKey(played);
				if (!seen.has(key)) {
					seen.add(key);
					yield { move, after: played, key };
				}
				if (potentialChecks) {
					for (const withPC of potentialCheckMoves(state, move, potentialChecks == "all")) {
						const pcAfter = cloneState(state);
						if (!applyMove(pcAfter, withPC, { result: results }).ok) { continue; }
						const pcKey = positionKey(pcAfter);
						if (!seen.has(pcKey)) {
							seen.add(pcKey);
							yield { move: withPC, after: pcAfter, key: pcKey };
						}
					}
				}
			}
		}
	}
}

// Every legal move of the side to move's pieces onto the squares `pass` says (see eachLegalTurn), as
// { move, after }: from `state` (the turn's start), with "Not a King" already declared in `start` when `base` says
// so. A move that asks questions (en passant, promotion, castle) comes once for each combination of answers that
// is legal, as game.js canMoveLegally tries them.
/** @param {GameState} state @param {GameState} start @param {Move} base @param {boolean} results @param {"captures" | "quiet" | "all" | "promotions" | number[]} pass @param {Set<number>} [movers] @returns {Generator<{ move: Move, after: GameState }>} */
function* pieceMoves(state, start, base, results, pass, movers) {
	for (const piece of getPieces(start, start.turnColor)) {
		if (piece.captured > -1 || (movers && !movers.has(piece.r * 8 + piece.c))) { continue; }
		const farRow = start.turnColor == "w" ? 0 : 7;
		if (pass == "promotions" && !onePromotionAway(piece)) { continue; }
		const from = piece.coords();
		// (given the movers and one square, the caller has found that each can move there)
		for (const to of movers && Array.isArray(pass) ? [pass] : getMoveDestinations(start, from)) {
			const occupied = start.board[to[0]][to[1]] !== null;
			if (pass == "promotions" ? occupied || to[0] != farRow : pass == "captures" ? !occupied : pass == "quiet" ? occupied
				: pass != "all" && (!occupied || to[0] != pass[0] || to[1] != pass[1])) { continue; }
			/** @type {Record<string, boolean>[]} */
			const untried = [{}];
			while (untried.length > 0) {
				const answers = /** @type {Record<string, boolean>} */ (untried.pop());
				// Answer each new question "no", and keep "yes" to try next
				const ask = question => {
					if (!(question in answers)) {
						untried.push({ ...answers, [question]: true });
						answers[question] = false;
					}
					return answers[question];
				};
				const after = cloneState(state);
				const unanswered = /** @type {Move} */ (/** @type {unknown} */ ({ ...base, from, to,
					enPassant: undefined, promotion: undefined, castle: undefined }));
				if (!applyMove(after, unanswered, { ask, result: results }).ok) { continue; }
				const move = { ...base, from, to, enPassant: false, promotion: false, castle: false };
				for (const [question, answer] of Object.entries(answers)) {
					move[ANSWER_FIELDS[question]] = answer;
				}
				yield { move, after };
			}
		}
	}
}

// The move with a potential check added: for each possible king, every attacker that can be added, and (unless
// allOnly) each attacker alone. Not checked for being legal (applyMove does that).
/** @param {GameState} state @param {Move} move @param {boolean} allOnly @returns {Move[]} */
function potentialCheckMoves(state, move, allOnly) {
	// The turn up to where the potential check is added (as applyMove plays it)
	const before = cloneState(state);
	if (move.notAKing && !declareNotAKing(before).ok) { return []; }
	if (move.from && move.to && !startMove(before, move.from, move.to, move).ok) { return []; }
	const moves = [];
	for (const pcKing of findPotentialKings(before)) {
		let withKing = cloneState(before);
		if (!choosePCKing(withKing, pcKing).ok) { continue; }
		const attackers = findPCAttackers(withKing);
		if (!allOnly || attackers.length == 1) {
			for (const attacker of attackers) {
				moves.push({ ...move, pcKing, pcAttackers: [attacker] });
			}
		}
		if (attackers.length < 2) { continue; }
		// Every attacker: add each in turn, leaving out any the ones before ruled out or that would put the mover in check
		const added = [];
		for (const attacker of attackers) {
			const tried = cloneState(withKing);
			const result = addPCAttacker(tried, attacker);
			if (result.ok && !result.movedIntoCheck) {
				withKing = tried;
				added.push(attacker);
			}
		}
		if (added.length > 1 || (allOnly && added.length == 1)) {
			moves.push({ ...move, pcKing, pcAttackers: added });
		}
	}
	return moves;
}

export { legalTurns, eachLegalTurn, blankMove, onePromotionAway };
