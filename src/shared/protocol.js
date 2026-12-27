"use strict";

// The multiplayer protocol: the messages between a browser (src/client/socket-session.js) and the server
// (server/rooms.js). Shared by both, so it is plain JavaScript with no browser or Node code.
//
// Every message is one JSON object with a "type". Only moves cross the network, never game states: both
// sides replay the same moves with the same engine (src/engine), so they arrive at the same position.
// A move is plain data in the shape of notation.js parseMoveText (without "turn"):
//   { notAKing, from, to, enPassant, promotion, castle, pcKing, pcAttackers, resign }
//
// Browser -> server
//   { type: "create", color: "w" | "b" | "random", hintLevel }
//                                                     start a game; the server picks a join code. hintLevel: one of
//                                                     HINT_LEVELS, the hints both players get (default "captures")
//   { type: "create", color, hintLevel, rated: true, level }   ... a rated game (below), against whoever joins, or
//                                                     with level (search.js LEVELS), the computer
//   { type: "join", code }                            take the free seat in a game
//   { type: "resume", code, token }                   come back to your seat after a disconnect
//   { type: "move", seq, move }                       play a turn. seq = the number of moves played before it,
//                                                     so a move resent after a reconnect is never played twice
//   { type: "sync" }                                  ask for the whole move list again
//   { type: "rewind", keep }                          ask the opponent to take the game back to its first keep
//                                                     moves (0 <= keep < moves played). Replaces any request.
//   { type: "rewindAnswer", agree }                   answer the opponent's rewind request (true / false)
//   { type: "rewindCancel" }                          withdraw your own rewind request
//   { type: "hintLevel", level }                      ask the opponent to play on at another hint level (HINT_LEVELS).
//                                                     Replaces any request. Before anyone has joined it just applies.
//   { type: "hintLevelAnswer", agree }                answer the opponent's hint level request (true / false)
//   { type: "hintLevelCancel" }                       withdraw your own hint level request
//   { type: "leave" }                                 leave the game (the other player is told)
//   { type: "ping" }                                  keep-alive; the server answers "pong"
//
// A rated game changes its players' Elo ratings (server/ratings.js). Both must be signed in, and be different people, or
// one is the computer, which plays on the server. It can't be rewound, and its hint level is fixed once both are there.
// Leaving loses it, as does being disconnected or taking over a turn for too long (rooms.js awayMs, turnMs); but nothing counts
// until each side has played a move after Black's move 0 (RATED_PLIES).
//
// Server -> browser
//   { type: "welcome", id, code, token, color, moves, opponent, hintLevel, rated, bot, players, turnLeft }
//                     you're in the game (after create, join or resume). id: the game's among the saved ones
//                     (server/archive.js), for a link to it. token is your seat's secret: keep it
//                     to resume. moves: every move so far. opponent: one of OPPONENT below. hintLevel: the hint
//                     level the creator chose (HINT_LEVELS), which both players play at. bot: the computer's level,
//                     or null. players: see below. turnLeft: rated games: how long the side to move has left, in ms
//                     (null: no limit, or not started)
//   { type: "players", players, turnLeft }   who is playing: { w, b }, each { name, rating }, or null if they aren't signed in (or
//                     nobody is there yet)
//   { type: "result", winner, reason, ratings }   a rated game is over (RESULT; winner null: a draw). ratings: each side's
//                     { before, after }, or null if it doesn't count. When nobody can play on, "ended" follows.
//   { type: "move", seq, move, color, hash, turnLeft }
//                     move number seq was played by color. Also the answer to your own move. hash is the
//                     server's positionHash (src/engine/position-hash.js) after it, to catch copies that differ.
//   { type: "rejected", seq, error }   your move wasn't accepted (the game is unchanged)
//   { type: "sync", moves }            the whole move list: replace your copy of the game with it
//   { type: "rewind", keep, by }       a rewind is asked for by colour `by` (to both players; sent again on resume)
//   { type: "rewindEnded", keep, by, result }   the rewind request is over (REWIND). On "agreed" a "sync"
//                                      with the shortened move list comes just before it.
//   { type: "hintLevelAsked", level, by }   colour `by` asks to change the hint level (to both; sent again on resume)
//   { type: "hintLevelEnded", level, by, result }   the hint level request is over (HINT_CHANGE). On "agreed" the
//                                      game's hint level is now `level`.
//   { type: "opponent", status }       the other player's connection changed (OPPONENT)
//   { type: "ended", reason }          the game is over and closed (ENDED)
//   { type: "error", code, message }   a request failed (ERRORS)
//   { type: "pong" }

// The same, as types for the type checker (npm run typecheck): socket-session.js send and rooms.js send take
// only these. Messages that arrive are still checked by hand, since they come off the network.
/**
 * @typedef {number[]} Square [row, column], row 0 = rank 8
 * @typedef {"none" | "collapses" | "moves" | "captures"} HintLevel
 * @typedef {"w" | "b"} Color
 * @typedef {{ notAKing: Square | null, from: Square | null, to: Square | null, enPassant: boolean,
 *   promotion: boolean, castle: boolean, pcKing: Square | null, pcAttackers: Square[], resign: boolean }} Move
 *
 * @typedef {{ name: string, rating: number }} PlayerInfo
 * @typedef {{ w: PlayerInfo | null, b: PlayerInfo | null }} Players
 * @typedef {{ before: number, after: number }} RatingChange
 *
 * @typedef {{ type: "create", color: Color | "random", hintLevel: HintLevel, rated?: boolean, level?: string }
 *   | { type: "join", code: string }
 *   | { type: "resume", code: string, token: string }
 *   | { type: "move", seq: number, move: Move }
 *   | { type: "sync" | "rewindCancel" | "hintLevelCancel" | "leave" | "ping" }
 *   | { type: "rewind", keep: number }
 *   | { type: "rewindAnswer" | "hintLevelAnswer", agree: boolean }
 *   | { type: "hintLevel", level: HintLevel }} ClientMessage
 *
 * @typedef {{ type: "welcome", id: string, code: string, token: string, color: Color, moves: Move[], opponent: string,
 *     hintLevel: HintLevel, rated: boolean, bot: string | null, players: Players, turnLeft: number | null }
 *   | { type: "players", players: Players, turnLeft: number | null }
 *   | { type: "result", winner: Color | null, reason: string, ratings: { w: RatingChange, b: RatingChange } | null }
 *   | { type: "move", seq: number, move: Move, color: Color, hash: string, turnLeft: number | null }
 *   | { type: "rejected", seq: number, error: string }
 *   | { type: "sync", moves: Move[] }
 *   | { type: "rewind", keep: number, by: Color }
 *   | { type: "rewindEnded", keep: number, by: Color, result: string }
 *   | { type: "hintLevelAsked", level: HintLevel, by: Color }
 *   | { type: "hintLevelEnded", level: HintLevel, by: Color, result: string }
 *   | { type: "opponent", status: string }
 *   | { type: "ended", reason: string }
 *   | { type: "error", code: string, message: string }
 *   | { type: "pong" }} ServerMessage
 */

const PROTOCOL_VERSION = 1;

// Where the websocket lives on the server
const SOCKET_PATH = "/ws";

// opponent status
const OPPONENT = {
	WAITING: "waiting",           // nobody has joined yet
	CONNECTED: "connected",
	DISCONNECTED: "disconnected", // was here; their seat is kept for them
};

// ended reason
const ENDED = {
	OPPONENT_LEFT: "opponent_left",
	EXPIRED: "expired",           // nobody was connected for too long
	RESULT: "result",             // a rated game was decided without a last move: "result" said how
	NOT_COUNTED: "not_counted",   // a rated game stopped before both sides had moved, or by no fault of theirs
};

// result reason: the engine's own (state.result), or
const RESULT = {
	LEFT: "left",                 // the loser left
	AWAY: "away",                 // ... was disconnected for too long
	TIME: "time",                 // ... took too long over a turn
};

// A rated game counts once this many plies have been played: Black's move 0, then a move each
const RATED_PLIES = 3;

// rewindEnded result
const REWIND = {
	AGREED: "agreed",
	DECLINED: "declined",
	CANCELLED: "cancelled",       // the asker withdrew it
	MOVED: "moved",               // a move was played instead, so it no longer applies
};

// How much the board helps before a move is submitted (the Settings tab's Hint Level), least first:
//   none       nothing: not even the collapses the move causes are shown until it is submitted
//   collapses  the collapses, but not where a piece can move
//   moves      the collapses and where a piece can move, but captures not picked out
//   captures   everything
const HINT_LEVELS = ["none", "collapses", "moves", "captures"];

// hintLevelEnded result
const HINT_CHANGE = {
	AGREED: "agreed",
	DECLINED: "declined",
	CANCELLED: "cancelled",       // the asker withdrew it
};

// error code
const ERRORS = {
	BAD_REQUEST: "bad_request",
	NOT_FOUND: "not_found",       // no game with that code (or it has ended, or the server restarted)
	FULL: "full",                 // both seats are taken
	BAD_TOKEN: "bad_token",
	NOT_IN_GAME: "not_in_game",
	REPLACED: "replaced",         // your seat was resumed from another tab or device
	NOT_RATED: "not_rated",       // you can't play this rated game (the message says why)
};

// Join codes look like "TIGER-42": a short word and two digits, easy to read out and type.
// normalizeCode accepts what a person might type ("tiger 42", "Tiger42", " TIGER-42 ") and returns
// "TIGER-42", or null if it can't be a code.
function normalizeCode(text) {
	if (typeof text != "string") { return null; }
	const m = /^([A-Z]{3,8})(\d{2})$/.exec(text.toUpperCase().replace(/[^A-Z0-9]/g, ""));
	return m ? m[1] + "-" + m[2] : null;
}

export { PROTOCOL_VERSION, SOCKET_PATH, OPPONENT, ENDED, RESULT, RATED_PLIES, REWIND, ERRORS, HINT_LEVELS, HINT_CHANGE, normalizeCode };
