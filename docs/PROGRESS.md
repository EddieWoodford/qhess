# Progress

Compact notes for whoever works on this next. Tests: `npm test` (node), and the browser page `tests/test.html`
(start_test.bat, or the `qhess` preview in `.claude/launch.json` at /tests/test.html, then Run tests: replays the
example games against tests/snapshots.json, plus multiplayer and page-feature checks), or headless with
`npm run test:browser`. Types: `npm run typecheck`. CI (pages.yml) runs all three before deploying.

## Show final collapse (2026-12-30)
- A switch by Share (#finalSwitch; settings.js `showFinal`, off by default, remembered), only while stepping through the history: it takes the
  place of the other history buttons, now `hidden` then (Share keeps its place: style.css .final-switch). It circles the types each
  piece still has at the end of the record, until it has collapsed to one: board-view.js finalTypes (.glyph-final), from strength.js finalPosition. A pawn that
  promotes later has its P circled until it does.

## Chart of who was ahead, by the move history (2026-12-30)
- History tab: #strengthChart beside the lines, both inside #historyBox (what scrolls), so they always line up; the lines are all
  equally tall (style.css 6.4). White's share from the left (clip-path polygon), a line at the ply shown. history-view.js drawChart.
- strength.js: the share, for the bar and the chart. The chart is always the quick `evaluate` of each position (recordShares, which only
  plays the new plies), so against the computer its end can differ from the live bar (the search's rating). In every kind of game;
  the Computer tab's switch (showRating) hides it with the bar. --panel-width is 20% wider for it.

## Feedback: board size, hover, the levels' texts (2026-12-30)
- The board is always in the middle of its room, and of the screen (.container's padding is the same on both sides), and grows smoothly
  with the window (tests/browser/layout.js checkWidths): equal columns beside it, at least --side-width. With nobody named, the
  players' rows and columns take no room, but for the menu button's on tall screens (--menu-room).
- Buttons grow when pointed at, but not in the side panel's tabs or the dialogs: there it made scrollbars, and flicker.
- level-info.js `notes` (choosing a level) may compare levels; `playing` and `brief` (by the board) must not mention another.

## Import dialog: Paste & load (2026-12-29)
- #importPaste (main.js) puts the clipboard's text in the box and loads it as Load does. An empty or unreadable clipboard only shows
  a message (#importError): loading empty text would clear the game. recordProblem refuses text without a turn label ("hello") for the same reason.
- Reset asks about exporting unless the record is as last exported or (2026-12-30) as pasted into Import: importMoves(pasted) -> markExported.
  Moves edited by hand in the box still count as unexported.

## The board's surroundings: players, controls under the board (2026-12-29)
- .play-area holds #playerB, #playerW, the board's area and .controls (status bar and demo bar). Wide: the controls under the board
  (tried on its left: the user found it weird); players on the right, each at their side's end (`:has(.board.flipped)` swaps them); the
  board takes the height left. Tall or nearly square: player (right aligned), board, player (left aligned), controls at the bottom; the
  players shrink before the board does.
- Which of the two is by the room .play-cell has (`@container play`, style.css 8), not the screen, so with the side panel open the rest is
  laid out as a screen that size would be (the user's wish). Only the panel's own overlay and the menu button's gutter go by the screen
  (`@media (max-aspect-ratio: 11/10)`; main.js has the same number).
- The two move buttons go one above the other only where that doesn't make the board smaller: status-view.js fitButtons tries it.
  Together they are always as wide as the board (the user's wish), so the helper text, when on, is in a row above them.
- players-view.js: names (account's, or "You" / "Opponent"), only in a multiplayer or computer game, and under the computer's what its level
  does (LEVEL_INFO notes; Computer tab switch `showLevelNotes`, on by default, body.hide-level-notes). The user wants them never to scroll:
  fitNotes says them in the fullest way that fits (notes, brief, its first sentence, nothing). So #mpBadge no longer names the opponent,
  and isn't there against the computer.
- The prompt ("Move helper text") is a Settings switch, `showHelper`, off by default (body.hide-helper). What the opponent asks (rewind, hint
  level) and why a multiplayer game ended show anyway (`.prompt.needed`).
- "Add Potential Check" is written "Add PC" where the button is too narrow for it on one line (status-view.js fitLabel).
- The text about the computer's last search (moves ahead, seconds, pawns) is gone, by the user's wish; the who's-ahead bar stays.
- The staged move's notation is gone from the page (still in the history). tests/browser/layout.js checks the board's size and the order.

## Ratings from scratch, and the bots' names (2026-12-28)
- `npm run elo`: ai-match.js's ladder for ever, two games at a time, into tools/level-results/ladder-2.jsonl; the user starts and
  stops it (Ctrl+C) and it carries on. ladder.jsonl is from before the king rule change: don't mix them. A change to the
  rules, a level or the opening book makes ladder-2's games stale.
- **The app's ratings are from ladder-2** since 2026-12-29 (1059 games, about 46 a pair): the order is as before, each level 0 to 135 higher,
  Einstein 2505 +-272 against Goudsmit. With more games: `node tools/ai-match.js report tools/level-results/ladder-2.jsonl`, and put
  the numbers in level-info.js `elo` by hand; reorder LEVEL_INFO if the order changed (it is also the ladder's order, and the slider's).
- The levels are shown under physicists' names (level-info.js; for fun, better known = stronger), Goudsmit (random) to Einstein
  (expert). The ids (easy, hard-3k...) stay in code, saved games and these notes. If the order changes, the names should
  stay with the places, not the ids; then the notes that mention other bots, and the tests, change too.

## Accounts and rated games (2026-12-28, branch `user-logins`)
- What the user has to do on the live site: docs/ACCOUNTS_SETUP.md. Until the variables are set (accounts.js `accountsConfig`) there is no
  Account tab, and the live site plays as before. start.bat sets QHESS_DEV_LOGIN=1: a pretend sign-in, email codes in the server's window.
- Accounts are used at the Railway address for now, which serves the page as well; the user may buy a domain for Qhess.
- Decisions of the user's: never store the email or other personal data; a name of their own; a privacy note (privacy/) and deleting
  the account; one rating for games against people and the computer; the computer on the server for rated games, for now.
- Who: users.js. An identity is HMAC(QHESS_ID_SECRET, service + id): change the secret and every account is lost. oidc.js asks for `openid`
  only. email-codes.js: the address is only passed to the sender; attempts are in memory. Never log an address or a service's error text.
- The cookie is the server's address's own (`__Host-`, SameSite=Lax), so the page must be on the same site: server-address.js STATIC_HOSTS
  `accounts` (not at github.io). Requests that use it check Origin exactly, websocket too (`accounts.userOf`).
- Rated games: rules in protocol.js, refereed in rooms.js ("Rated games": inPlay, startTurn, startAway, settle, forfeit, callOff). A game counts
  from RATED_PLIES on. After a restart the limits start afresh; if both players stay away, it is called off, not lost.
  ratings.js: Elo from 1000, K 40 for 20 games, then 20; levels at their level-info.js Elo. rated_results keeps all that's needed to work the
  ratings out again. The same win against the computer counts once (plies_hash).
- The computer there: rooms.js botTurn → bots.js → bot-worker.js → src/engine/ai/seeded.js: a fresh search each turn, with random numbers from
  the game's seed and turn, so a game can be checked by playing it again (seed and engineVersion are kept with the result). That is
  what would let it move into the page later, with the server checking. Unrated computer games are in the page as before.
  One rated computer game at a time per user.
- For the page, a rated computer game is a multiplayer game whose opponent is `info().bot`.
- Games being played are in the database (store.js SqliteGameStore) and carry on after a restart.
- Tests: accounts, oidc, names, ratings, rated, bots, restart; account-client.js is a signed-in player. tests/browser/accounts.js runs beside
  the page tests (`npm run test:browser -- --shots <folder>` keeps screenshots).
- Not tested: real Google / Microsoft sign-ins and real emails; Expert's speed on Railway.

## Settings: the hint level's slider, the theme's switches (2026-12-28)
- Hint Level is a slider like the computer's level, with the level's name and what it shows under it (render.js drawHintLevel, HINT_NOTES).
  In a multiplayer game, dragging it only shows the texts; letting go asks the opponent, and it stays at the level asked for until
  they answer (then drawSettings puts it at the game's). drawSettings leaves it alone while it is dragged (`:active`).
- The theme is four switches (.theme-switch), each between two named options, in THEME_CHOICES order (off: the first). settings.js
  handles a setting with `choices` as a slider's position or a switch's side; the buttons with data-value are gone.

## Button text always fits (2026-12-28)
- Text buttons (.historyButton, .sidebutton) have a min-height, not a height, and a .button-row wraps, so give a new one no fixed height.
  tests/browser/buttons.js checks every button at five screen sizes, with its own text and with a long one.

## Themes: page, and board shade x colour x pieces (2026-12-27; the shade apart from the page 2026-12-28)
- Four settings: `page` and `shade` (the board's), each dark / light, following the device until chosen; `board` (grey / brown,
  default brown) and `pieces` (simple / distinct, default distinct). themes.js: the id is `{shade}-{board}-{pieces}`, a file each in themes/,
  exactly those eight (tested). themes/index.json, the server's code for it, `qhess.themePage` and dropping in extra themes are gone.
  settings.js `fromOldTheme` maps a remembered old theme; a remembered page without a shade is from when they were one, so choosing
  a page remembers the shade as well.
- The page and board can be opposite, so nothing on the board uses the page's colours (style.css 1) or the other way round. The theme
  has `--board-edge-col` (frame, coordinates, and behind the captured pieces in the panel), `--board-text-col` (coordinates, demo
  bubble) and `--board-ground-col` (what the fills mix with, demo bubble). The game over card is the page's, over any board.
- Text on the orange accent is `--on-accent` (black, 9.5:1; white was 2.2:1); orange text on a light page is `--accent-text` #9f4707.
- The user's rule for Distinct: a grey board has brown-tinted boxes, a brown board grey ones (Black's is near-black navy on both dark
  boards). Simple and Distinct share a board; highlights are per shade.
- The hovered / potKing / potAttacker fills are 35% (were 60 / 55 /
  55), else Simple's pieces faded on them (1.8:1, now >= 3.5:1).
- themes.test.js: pieces >= 4.5:1 on their boxes (Distinct), >= 3:1 on both squares (Simple). A side's types are >= 3 OKLab dE apart
  for every colour vision. A lighter red on the dark boards was tried: too near the green for deuteranopia.

## Arrow tuner (2026-12-27)
- `tools/arrow-tuner.html`: standalone page (file:// or the server) where the user tunes the arrows' look (shared head
  style, opacity, width, glow, start/end point; a colour per kind) on a dark and a light board, and downloads
  `arrows.css`, which replaces the one in the repo's root: only the arrows' look is in it, all of it (the user wanted a
  file to drop in, not CSS to paste). The committed one is the old look until they do. Its boards use the real style.css and
  themes/ (a shadow root each) and the exported CSS itself, so there is little to keep in step.
- CSS can't shape a path, so board-view `arrowLook` reads `--arrow-head`, `--arrow-width`, `--arrow-depth` (0 the
  square's edge, 1 its middle) off `.move-arrow`; unset: the old shape. The shape is in src/client/arrow-path.js, copied
  into the tuner (tests/node/arrow-path.test.js checks). Exported lengths are in squares; the glow is `.arrow-edge` blurred.
- tests/test.html checks the squares arrows run between (`arrowSquares`), not exact points, so it passes with any export.

## A king isn't offered squares in check (2026-12-27)
- All of this at the Captures hint level only (the user's choice); below it a king can be tried there, as other pieces.
- The page's destinations (marks, clicks, drags) come from controller destinations -> game.js getOfferedDestinations: for a known king, or the
  possible king under potential check, without the squares where it would be in check. Other pieces' moves that leave
  the king in check are still offered, and shown as invalidMoveIntoCheck. The engine and search still use castling.js
  getMoveDestinations (unfiltered, faster). tests/node/offered-destinations.test.js, with the user's game.
- Hovering such a square with the king picked or dragged adds red arrows to it from what
  attacks it there: controller hoverAttacks -> game.js getAttackersIfMoved, into `arrows.attacks`.
  Mouse only (touch: by dragging). tests/test.html "hover: ...".
- At checkmate (2026-12-29, the user is trying it out; it replaced hovering there) every attack round the losing king
  always shows, at the Captures hint level only (below it just the check), and in replay / review at the final position
  (making the arrows opaque there was tried, and undone by the user): game.js getMateAttacks,
  the check and getAttackersIfMoved for each of the king's squares. One arrow per attacker and direction, to the
  furthest square, so a rook's or bishop's line has one head.
  Each attacked square, the king's own too, has the capture ring (2026-12-30): getMateAttacks `squares` -> view `mateSquares`.
  At checkmate the red arrows go under the other arrows (drawArrows attacksUnder); in play they stay over the last move's.

## Rule change: a known king is never beside a possible king (2026-12-27)
- The user's rules: K never beside K; two possible kings may be side by side; a known king never beside a possible one.
  The known king's side can't bring them together (moving into check: a possible king attacks with its king moves). If
  the other side does, its piece loses its K: game.js ruleOutKingsBesideKing, at the end of startMove, also when a
  capture makes the opponent's king known. If no other piece could be its king: movedIntoCheck.
- Replaced (reverted) the rule of 2026-12-26, that a possible king never attacks with its king moves. So potential
  checks can again be declared with king moves. The opening book and the ladder's games and Elo were made before both.
- tests/node/king-attack.test.js, with the user's game that showed the need; random-games.test.js checks it every ply.

## Every game saved, games page, reviewing (2026-12-26)
- server/archive.js: SQLite (node:sqlite, no package), one row per game: its plies as notation, `parent_id` + `fork_ply`
  for a branch, `root_id` for the family. Writers send ALL the plies after each move with any id of the family;
  `record()` decides: nothing new / the writer's own game goes on / a new branch, off the game that owns the position
  left (not always the one being played). So resending is harmless, and nobody changes another writer's game.
- Online: rooms.js `keep()` after each move (writer "online", which a browser can't claim). Single / computer: controller.js
  `savePlayed` → game-log.js (ids per tab in sessionStorage; new id on Reset, Import, new computer game; retries while
  the server is away). Not the demo. All from White's first move.
- server/games-api.js: POST /api/games is open to anyone (replayed through the engine, size and rate limited, database capped
  at 400 MB); GET /api/games (the list) and /api/games/<id> are open too: the user didn't want a password.
  So the list leaves out online games' join codes (with one, someone might take over a seat). CORS open: Pages uses it.
- Reviewing: `?game=<id>` → controller.js startReview: ui.review, a LocalSession in replay at the end; doesn't touch the
  tab's saved game. Each opening writes as a new writer, so playing on always branches, even from an unfinished end.
- Share button (`linkButton`; History tab, all kinds of game): controller.js gameId() posts the plies once more and gets back the id of
  the game holding them (so a branch links to itself); online, `welcome.id` says which family. Off until White has moved.
  Stepped back, the link adds `&move=40w` (the ply's label: the position after it) and the tooltip says so; at the end,
  or live, none. join-link.js moveShown / pliesToShow; missing or broken → the end. Playing on from a review drops it.
- The page is /games/: games/index.html + src/client/games-page.js. The level names and Elo moved to level-info.js (LEVEL_INFO).
- Env: QHESS_DB (default data/games.db; start_test.bat uses :memory:; can't open → memory, with a warning).
  Railway needs a volume and two variables (README): the user sets those.
- Not done: deleting games.

## Deploy tried twice (2026-12-23)
- Two CI runs (2026-11-26, 2026-12-22) passed every test, then deploy-pages failed with "No artifacts named
  github-pages", half a second after the upload succeeded: GitHub's lag, not the code. pages.yml now waits 20 s and
  deploys once more if the first try fails.

## Elo ratings of the levels (2026-12-25)
- tools/elo.js: ratings fitted to all the games at once, Random = 0 (the user's choice), with 95% margins; in
  `ai-match.js report`. A clean sweep gives no finite gap, so neighbours get one imaginary draw each, and ratings that
  rest on it show as "?".
- The main five sweep each other, so there are eight in between (search.js LEVELS: easy-50, hard-12k...). `ladder` plays
  each against the two next to it in ai-match.js LADDER. Append new LEVELS at the end (their index seeds games).
- 2026-12-26: all 13 are in the game too (the user's wish; the names are "for now"): level-info.js LEVEL_INFO has the
  slider's order, names, Elo and notes. Update its `elo` by hand when new games change the ratings.
- First run, 144 games, every pair of levels, **with the first work measure** (tools/level-results/games.jsonl; don't add
  to it): each level swept all below it, 14-0 or 16-0, but for Easy v Random 9-1-4 and Expert v Hard 15-1.
- The ladder, with the measure now in: tools/level-results/ladder.jsonl (started 2026-12-25, overnight; it began with
  the first run's games between Random, Easy and Medium, which have no work limit). To carry on, when the user asks:
  `node tools/ai-match.js ladder tools/level-results/ladder.jsonl HOURS`. Changing a level or bot makes its games stale.
- **Ratings** (1140 games to 2026-12-26, 48-50 a pair; 95% margins against Random): Random 0, Easy 158 +-88, easy-50
  245, medium-400 468, medium-150 807, Medium 1018 +-173, hard-3k 1264, hard-12k 1383, hard-35k 1536, hard-80k 1898,
  Hard 2063 +-240, expert-140k 2275, Expert 2370 +-254. Gaps: Easy-Medium 859 +-161, Medium-Hard 1045 +-173,
  Hard-Expert 307 +-97. After 543 games the margins were about 1.45 times as wide, and the order was the same.
- Elo fits only roughly: neighbours in the ladder often score less than the ratings say, pairs two apart often more.
  Expert v Hard was 35-9-6 (76%, a gap of ~200; the fit says 85%). 140 games stopped at 300 plies (draws), mostly close.
- Slowest turns: Expert 23 s (average 5.5), Hard 13.7 s (average 3.2), with two games at a time.

## Levels think by work, not time (2026-12-25)
- The user's wish: a level's strength mustn't depend on the CPU's load. Level `work` (search.js) replaces timeMs: Hard
  200000, Expert 350000, about 3.5 s and 6 s on this PC (57000 a second); no time cap, so a slow device takes longer.
- The unit: copies of the position made (state.js `copiesMade`) + squares looked at to find moves (moves.js
  `squaresLooked`) / 256 (a power of 2, to be exact). First it was copies alone (150000, 250000), but won endgames on
  an open board took up to 4 times as long (37 s a turn). Rate's spread over 26 full turns: 52% before, 6% now.
- Slices too (player.js SLICE_WORK 2000, was 30 ms), as where a search is cut decides what is searched again.
- Pondering counts towards the same limit: the answer comes sooner but no stronger (before, it was extra time, up to
  60 s). It still leaves its scores in the shared table, a small effect. PONDER_MS and startClock are gone.
- Level `nodes` (positions) stays only for tools/reveal-tests.js, so its saved games replay. RATING: work 14000.
- tools/ai-match.js: now a tournament between the levels, resumable, no clock (see its top).

## Random level, the level slider, one rating for every level (2026-12-23)
- LEVELS.random: depth 0 (SearchJob then searches nothing), randomness Infinity: any legal turn, equally likely.
- Computer tab: a slider (#cpLevelSlider, positions = computer-view.js LEVEL_INFO's order; the chosen level's name under
  it) instead of radios; its notes, dot points on what the level does, below (keep them true to search.js LEVELS).
  In #cpStart, so not shown during a game.
- The bar and #cpSearch always use Expert's scoring (freedom), which the other levels mustn't know of: player.js
  RATING, a search of its own (new Searcher, 4000 positions, 0.1 to 0.5 s) of the position after the turn chosen,
  becomes the reply's `rating`. Also for Expert's book moves; else Expert's rating is its own search's. With no
  search (stepping back, reloaded): evaluate(state, true).

## Freedom: Expert keeps its pieces' options open (2026-12-23)
- evaluate.js: FREEDOM_BONUS (20) for each type each uncaptured piece could still be (`typesOf`) instead of
  KNOWN_WEIGHT (a bonus for known strong pieces). **Only Expert** (the user's wish): Level `freedom` (search.js LEVELS),
  passed on by SearchJob / Searcher.freedom to `evaluate(state, freedom)`; a Searcher forgets its scores when it
  changes. Showing where the queen is also takes Q from the
  other pieces: up to ~4 pawns in all.
- From the user's idea that Expert shouldn't reveal strong pieces early, tested by self-play without the book:
  tools/reveal-tests.js (`cost`, `match`, `report`; see its top). The opponent is evaluate.js without freedom,
  so that saved games (tools/reveal-results/) can be added to. Score %, 95% margin by pairs of games.
- cost, 3000 positions a turn (50% = free): a piece at home seen to be Q/R 39.6 +-8.5 (96 games); one already out
  seen to be Q/R/B 59.9 +-9.5 (76); a pawn lost 46.4 +-8.3 (96: no use as a scale).
- match v the old scoring, 3000 positions, ~162 games each: **freedomDouble (now in) 77.5 +-5.3**, Kept 73.1 +-6.1,
  Value (types by their value, the user's idea) 71.9 +-5.8, freedom (10) 71.3 +-6.4, All 67.6 +-6.1, Half 66.7 +-6.9.
  100 games: stageBig 64.0 +-8.3, neutral 52.0, stage 51.0, swarm 51.0 (+-7 to 8).
- 12000 positions, 60 games: freedom (10) 80.0 +-9.2, stageBig 59.2 +-10.9.
- Not settled: double's lead over 10 (+7.8 +-8.4 on the same openings); bigger sizes (Triple, Quad ~77%, but only ~23
  games each); double at 12000 positions or near Expert's real 5 s a turn (not played).
- To carry on (only the missing games are played), when the user asks; at most two at a time:
  `node tools/reveal-tests.js match tools/reveal-results/sizes.jsonl 50 3000 0 1 freedomTriple,freedomQuad,freedomValueDouble`
  `node tools/reveal-tests.js match tools/reveal-results/variants2.jsonl 90 3000 50 1 freedom,freedomValue,freedomHalf,freedomDouble,freedomAll,freedomKept`
- **The book still has the old scoring**: Expert's opening moves from it are as before. A rebuild (5 to 9 hours,
  tools/build-book.js) is the user's decision; its SearchJob level then needs `freedom: true`, and an empty start.

## Who's-ahead bar steadied (2026-12-23)
- search.js Choice `rating` (`steadyRating`: average of the last two finished depths' best scores; a mate as it is)
  is what the bar and #cpSearch show; `score` still decides the play. Why: one position of a user game read +2.9 /
  -0.1 / +2.1 at depths 2 / 3 / 4. player.js "chosen" has both; the session's "moved" event has only `rating`.

## Against the computer: the bar and text by the board; the panel's close button (2026-12-23)
- computer-view.js: #cpBar, beside the board in #gameArea so as not to shrink it: upright on its left (your side at
  the bottom), or flat below it (White left) on tall screens; style.css 7.1 `--board-size`, `--bar-space`. White's
  share (`whiteLead`, centipawns:
  the computer's last search score; without one, or stepping through the history, `evaluate`; share = logistic, 68%
  at 3 pawns; full only for a mate; ticks at every eighth, so it isn't taken for a scroll bar), and #cpSearch, in the status bar, the search's figures (moved from the Computer tab; hidden while
  stepping back and once the game is over). The Computer tab's switch (settings.js `showRating`, on by default,
  remembered) hides both: body.hide-rating.
- The panel's ✕ was there but under the Settings tab: style.css `--tabs` was still 4 after the Computer tab made 5.
  Browser test "side panel: the close button shows on every tab".

## Expert level: an opening book (2026-12-22)
- LEVELS.expert = Hard + `book: true`, 5 s a move. Computer tab radio "Expert"; the figures say "Computer: played
  from its opening book" (Choice / "chosen" / "moved" / SearchFigures carry `book`).
- src/engine/ai/book.js: `canonicalKey(state)` = min positionKey of it and `mirrorFiles(state)` (files a<->h, piece
  list index mirrored, Bb/Bw bits swapped): the start is left-right symmetric, so a position and its mirror share
  one entry. Checked: same evaluation, same turns, same search choice and score (game 3, 7 positions; and a test).
  `readBook(data)` carries scores back up (a turn into a book position = minus that position's best);
  `bookChoice` plays any book turn within BOOK_MARGIN (30) of the best, found by matching legalTurns' canonical
  keys; `loadBook()` dynamic-imports book-data.js via `new URL(…, import.meta.url)` (so the deploy stamps it).
  player.js loads it on the first message whose level wants it; messages meanwhile wait in order.
- search.js Level `exact` (default 1, all with randomness): the best `exact` root turns get exact scores (each
  later one is searched against the exact-th best so far).
- tools/build-book.js `node tools/build-book.js N [--workers 2 --depth 4 --exact 6 --max-ply 12]`: searches N more
  positions (fresh Searcher each, quiescence 4), writing book-data.js after each (stop and rerun to grow it). A
  non-empty book keeps its depth/exact. Since 2026-12-22 (evening) it only searches positions where the book's own
  side is to move, likeliest first, for each side: its own turns = what bookChoice would play now, the opponent's =
  every legal turn, weighted by a ~0.6 s depth 2 ranking (`replyWeights`: 30% the best (Hard's), 40% by score, 30%
  evenly). (Before: both sides alike, only the 6 best turns followed.) `replies` in the data lists the opponent's
  replies the book answers: readBook scores a turn no better than the worst of them.
  Don't removeAllListeners() on a Worker: its own go too, and it never answers again.
- The first book: 240 positions, depth 4, exact 6 (~115 an hour with 2 workers; pauses if the PC sleeps).
- On this PC (4 cores) use `--workers 6`: ~75% faster than 2 in a timing test; 8 adds only ~7% more. Workers with
  nothing to do wait for another's result (before, all but two quit at startup).
- v Hard, both 1.5 s, 20 games from the start: 13-5, 2 drawn, but **not evidence that the book helps**: Expert played
  only 0-2 book turns a game. In the 7 games with none (Expert = Hard then) it went 5-1-1; with 1-2, 8-4-1.
  Coverage is the problem: each position keeps 6 replies of ~125, and only 4 of the 65 first moves. As White,
  Expert's one first move within BOOK_MARGIN is e2e4; Hard answers a7c5, not among the six (at depth 4 it's worse
  for Black: White +70). As White, Hard often opens c2e4, not in the book either (about even). Hence the builder's change above.
- The book now (2026-12-23): 1,044 positions. Rematch, same settings: Expert 14-5, 1 drawn (one of the wins, one of
  the losses and the draw were unfinished at 300 plies, judged by evaluation). 3.6 book turns a game (1-6), up from
  0.7. Games with 4+ book turns went 11-1-1, with 1-2 3-4: suggestive only (few games, openings repeat, and the 240
  book's 13-5 came with hardly any book play). The builder favours Hard's replies, so expect less of it v people.
  Not tested: the real times (Expert 5 s, Hard 3 s).
- tests/node/book.test.js: mirror, exact, readBook, bookChoice, the book's first 40 positions' turns legal, Expert
  answers from the book via ComputerPlayer.

## Hard threw pieces away: material fixed (2026-12-21)
- User's game (Hard White): 1w. a2xa7(QR) 1b. b8xa7, 2w. g2xb7(QB)... Cause: material was the sum of each on-board
  piece's average identity value. Collapsing a piece to QR "gained" ~4.5 pawns, and losing it cost only an average
  piece (~2.4), as the survivors all keep every option (the AllDifferent filter can't say which one is gone).
- Now (evaluate.js sideScore): full army (same for both, so 0) - sum over captured pieces of valueOfBits(optionBits)
  + for promoted pieces valueOfBits(promotedBits) - valueOfBits(optionBits). What a piece on the board is doesn't
  count, except (but for Expert: Freedom, above) a KNOWN_WEIGHT (0.25) share of (valueOfBits(activeBits) - unknown piece's ~244): a known strong
  piece can act as one. After a2xa7 b8xa7 White is -362 (was +58); Hard now opens with a knight move.
- Captured material is valued together (evaluate.js lostValue): Sinkhorn-scaled piece x identity table, cached by
  the side's option pattern. Averaging each captured piece on its own overcounted by up to ~6 pawns in a match game
  (two "QR"/"QB" captures each counted half a queen). Checked against an exact count (DP over pieces x used-identity
  sets, ~2 ms a side: too slow for the search): Sinkhorn within 0.7 pawns, usually 0.2.
- Bug (old and new): SearchJob.finish picked at random among turns scoring the same as the best, but without
  randomness only the best's score is exact (later root turns get a null window: "no better" comes back as alpha).
  So Hard/Medium could play a turn that hangs a piece (c2c5 in a match game, at "1100" = really ~-440). Now with
  randomness 0 it plays scored[0] (stable sort: the exact one). Test from that position, 6 seeds.
- Deterministic tests: Level `nodes` (positions budget) as an alternative to timeMs (Searcher.nodeLimit, STOP in
  countNode; counted from startClock like the time; pondering unbudgeted). An unsliced search on a budget gives the
  same answer under any load (slicing redoes work, so a sliced one may differ). ai.test.js HARD = hard with nodes
  30000 instead of 3 s. computer-session tests wait for events (`eventually`, `stagedFinished`, `watchedPlayer`
  idle) instead of fixed sleeps; the budget-v-pondering test uses depth 3 + nodes 2000 (fresh < 3, pondered = 3).
  Passed with 8 CPU-hogging processes running. `node tools/ai-match.js hard medium 6 30000` plays on a budget.
- Matches v the old Hard (1 s a move, 2 random opening plies, 6 games, unfinished judged at +-300): weight 0 lost 2-4,
  0.5 lost 2-4, 0.25 drew 2-2 (2 draws). Tool: a scratch script importing an old copy of src (git archive).
- Later, fixed depth 3 for both (no clock), tie bug fixed in both: old evaluation 3-0 (1 draw) v new. Traced loss:
  new was ~+7 pawns after the opening, then lost it to middlegame tactics deeper than 3 plies (10w Nb5, 23w QRxg4).
  Not settled whether the evaluation lacks something or the depth is the problem; the user is playing the new
  Hard (2026-12-21) to suggest changes. The user asked: at most two background match games at a time in total.
- Tests: evaluation test replaced (a piece found not to be the queen changes nothing; the a2xa7 exchange < -300);
  "Hard doesn't open by capturing". Pondering test checks positions searched (more than twice), not depth: with
  many equal scores the opening search prunes less, and 2 s of pondering no longer reaches another depth.

## Computer opponent, phase 4: in the page (2026-12-21)
- Computer tab (index.html #computerTab, src/client/computer-view.js; between History and Multiplayer): colour
  (White / Black / Random) and level (now a slider: see above), "Play the computer" (disabled in a multiplayer
  game); while playing, your colour, the level, thinking / waiting, and "Stop playing the computer" (asks first), which once the game is over is "New game" (offers to export, then
  shows the choices again). Starting a game closes the side panel.
- controller.js: `ui.computer = { color (yours), level } | null`; session = ComputerSession (computer's colour =
  oppColor(yours)). `isLive()` = multiplayer or computer: replay uses viewSession, Back to game / stepping to the
  end = exitReplay. New UiState "waitComputer" (in WAITING_STATES; multiplayerWait returns it on the computer's
  turn). The session's onChange adopts (in replay it only grows the record); `computerEvent` "moved" draws its move
  sliding in with the last-move arrow. pcRule is always on (the computer plays the full rules), Black's view and the
  Potential Check switch are locked (render.js drawSettings); playing Black flips the board.
- Taking back: step back (back1) skips to the player's own previous turn (`toMoveAfter(plies)`), and Resume from
  here = `loadComputerGame(record.slice(0, plies))` -> `ComputerSession.load(lines)` (new: resets, replays, then
  the computer thinks / ponders). Import and Reset (newGame leaves replay first) work on the computer game.
- Staging: `tellStaged()` (in setState) sends the staged turn (JSON of turnMove in showCompleteMove, else null) to
  session.stage when it changes, so pondering starts with it.
- Saving: sessionStorage "qhess.computer" = { color, level, record }, apart from "qhess.game" (Stop returns to the
  single-player game). init() resumes it unless a multiplayer seat / join link wins; starting multiplayer clears it.
  The demo can't start during a computer game (setTour).
- Status bar: "White (you)" / "(computer)", "The computer is thinking…"; the badge line says "Computer · Medium ·
  you are White".
- Tests: browser "computer: plays its side, steps back to your turn, resumes, reloads, stops" (tests/test.html,
  through the tab's buttons; loadGame clears qhess.computer); Node `load` test. Checked by hand in the preview.
- Search figures: computerEvent keeps `ui.computer.search = { depth, score, ms, pondered }` (not for the move-0
  pass, depth 0; cleared by a new game / load; not saved). computer-view.js `searchText` shows it under the facts
  (#cpSearch): "Its last move: looked N moves ahead in X s[, having started on your turn]. It rates the position
  +0.7 pawns for you" (score negated, /100; |pawns| < 0.5 "about even"), or a mate ("checkmate ... in N moves",
  N = ceil(plies / 2) from MATE - score). Browser test checks it shows, and is empty in a new game.
- Left (ideas): Hard in the opening only reaches depth 2-3.

## Computer opponent, phase 3b: pondering (2026-12-21)
- player.js messages added: `{ type: "ponder", history, level }` (the opponent's turn: ponder), `{ type: "staged",
  move | null }`, `{ type: "visible", visible }`; "stop" also ends pondering; "chosen" has `pondered`. Levels may be
  a Level object as well as a name.
- Pondering: the opponent's PONDER_TURNS (4) likeliest turns, ranked for them by the Searcher's table score for the
  position after (else evaluate), each get an untimed SearchJob keyed by positionKey(after); slices go round robin,
  the staged turn's job (added if new) first. Idle once all are finished or after PONDER_MS (60 s), paused while not
  visible. "choose" looks up positionKey of the new position: found (and the game not over) -> that job,
  `startClock()` (a timed level gets its full timeMs on top), else a new job. Not on move 0. Pondering shares the
  one Searcher (table, turn lists) with the real search.
- SearchJob: `untimed()` / `startClock()`, `timed`; its own `nodes` (the Searcher's count is shared). The "each slice
  finishes one root turn" rule no longer exempts that turn from the level's time limit (Hard took 3.6 s).
- ComputerSession: sends "ponder" when it's the player's turn (after the computer's move, at start, after reset),
  `stage(move)` sends "staged" (phase 4: call it when a move is staged / unstaged), visibilitychange sends
  "visible"; the "moved" event carries `depth, score, ms, pondered`.
- Tests (computer-session.test.js): staged answer reused with the same score as fresh; unstaged likely turn answered
  at once; timed level (300 ms) deeper after 2 s pondering; paused while hidden; stop; the session's messages.
- Browser (preview, real worker, Hard): pondered and fresh replies both 3.0 s; in the opening both reach depth 3
  (2.5 s pondering + 3 s isn't enough for depth 4 there, ~26 s). The gain is later in the game, and instant answers
  for Easy / Medium when pondering finished.

## Deploy: one site-wide script version, no import map (2026-12-21)
- Why: module Web Workers don't reliably use the page's import map, so the computer opponent's worker would load
  unversioned (possibly stale cached) engine files after a deploy. Per-file versions in rewritten imports can't
  work: the scripts import in a circle (state -> piece -> moves -> state).
- deploy/stamp-versions.js now: version = hash of every script under src/ (paths and contents); `stampScript`
  appends `?v=<version>` to every relative `from "./x.js"` / `import "./x.js"` and `new URL("./x.js",
  import.meta.url)` in each script; `stampIndex(html, { scripts, style })` stamps the module script and style.css
  (its own hash). No import map. Cost: any script change re-fetches every script after a deploy.
- Checked by hand: a stamped `_site` copy served by its own server.js (temporary launch.json entry, removed): all 54
  page scripts and the worker (`worker.js?v=…`) loaded versioned; the computer answered from the worker; no errors.

## Computer opponent, phase 3: Web Worker and ComputerSession (2026-12-21)
- search.js `SearchJob(searcher, state, level, rng)`: `step(sliceMs)` returns the Choice, null (no turn) or
  undefined (more to do). Keeps each depth's finished root turns (`partial`), so a pause loses only the root turn in
  progress; each step always finishes one root turn first (else a slice shorter than one turn livelocked). Timed
  levels count pauses as time. `chooseTurn` = step(Infinity) until done; `startSearch` resets per-search state.
- `src/engine/ai/player.js` `ComputerPlayer(post, defer)`: the messages. In: `{ type: "choose", id, history, level }`
  (replaces any search), `{ type: "stop" }`. Out: `{ type: "chosen", id, move | null, score, depth, nodes, ms }`,
  `{ type: "error", id, message }`. Keeps the game as lines + state, playing only new plies when the history carries
  on from the last, else from the start. Searches in 30 ms slices (SLICE_MS) via `defer`.
- `src/engine/ai/worker.js`: the module worker around it; defer is a MessageChannel post (setTimeout is clamped).
- `src/client/computer-session.js` `ComputerSession({ color, level, startPlayer? })`: the session interface plus
  `color` (the computer's), `level`, `thinking`, `onEvent` (thinking / moved / error), `leave()`. Thinks on
  construction, after the player's accepted moves and after reset; refuses the player's moves (and surrender) on the
  computer's turn; ignores replies to an older question (ids). Starts `new Worker(new URL("../engine/ai/worker.js",
  import.meta.url), { type: "module" })`, or `inPagePlayer()` (same messages, setTimeout slices) where there's no
  Worker (Node) or the worker reports an error. Not yet used by the controller (phase 4).
- tests/node/computer-session.test.js (in-page player): move 0 pass, refusals, reset drops a stale answer, a game v
  random moves, ComputerPlayer ids/catch-up/stop/errors. ai.test.js: sliced search = whole search. Checked by hand in
  the preview browser: a real Worker answers (Medium 69 ms) and a 10 ms page timer fired 306/306 times during Hard's
  3 s. helpers.js `move()` now includes `resign: false`.
- Deploy: the worker's imports are versioned since the site-wide script version (section above).

## Computer opponent: Hard made stronger (2026-12-21)
- Quiescence (Level `quiescence`, Hard 4): every leaf plays out captures anywhere (stand pat or capture), up to 4
  plies. (Until 2026-12-21 only recaptures on the square just captured on: pieces left hanging elsewhere at the
  horizon were missed, and Hard leaked pieces in the middlegame.) Kept affordable by: victims most valuable first,
  each square's captures generated only when reached (`eachLegalTurn` `capturesOnly: square`, `movers`: only the
  pieces whose destinations include it, not listed again); delta pruning (DELTA_MARGIN 200). ~5x the positions of the old way at the
  same depth, at about the same cost each. Timed 1.5 s a move v the old Hard (recaptures only, old evaluation,
  tie fix): won both games on points at 120 plies (+7, +10 pawns), but neither by mate: it didn't convert.
- Converting (2026-12-21): in game 1's end the loser had 4 possible kings and 13 pieces on the board, so the winner
  could never declare a PC (isLate), and PCs are how a hidden king is found (each makes the defender move it or say
  Not a King). Now isLate also lets a side >= WINNING ahead hunt once the opponent has <= HUNT_POSSIBLE_KINGS (6);
  and evaluate charges a side >= WINNING behind HUNT_BONUS (60) for each possible king fewer than HUNT_CAP (6)
  (zero from 6 up: an early material deficit, all 16 possible kings, mustn't look like a gain; first tried with
  the sign the wrong way round). From game 1's end it now mates in 18 moves. Game 2's end wasn't really won (a
  pawn about to promote, which evaluate doesn't see): even with the code before or after.
- Promotions (2026-12-21): evaluate gives a piece that could be a pawn ADVANCE_BONUS [0,5,10,25,50,100] by ranks
  advanced, times its share of pawn identities (pawnShare: by count, not Sinkhorn); quiescence also plays out
  promotions onto empty far-rank squares (turns.js `promotionsOnly`, `onePromotionAway`; onto a piece they're
  captures), only generated when a piece of the side to move is one step away. No measurable cost. Game 2's end:
  Hard now scores the coming promotion (+2.85 -> +1.95) but it can't be stopped from there.
  Matches after all this (2026-12-21, Hard at 1.5 s a move, 2 random opening plies, colours swapped per pair):
  v old Hard (682b08c + tie fix) 10-0, v current Medium 10-0, every game by checkmate (17-63 moves).
  Note: `move.promotion` is only true when the generator asked (a piece that might not be a pawn); a known pawn
  promotes with it false.
- Losing captures (2026-12-21, from a user game Hard lost material early in): in the opening nearly every piece
  can capture nearly anything, so 4 plies of captures swelled (6b: depth 1 took 2967 positions, not 194; Hard got
  depth 1-2 in 3 s) and cut exchanges off mid-way, so scores swung +-500 with the ply cap's parity. Now quiescence
  skips `losingCapture`s: the capturer, as collapsed by the move, worth more than its victim and the square
  attacked by the opponent afterwards (only pieces in line or a knight's jump away are asked; promotions and en
  passant kept). 6b depth 1: 350 positions; 2 or 4 capture plies agree on the score; Hard no longer plays the
  user's f7xa2 (QB lost to b1xa2). Cost per position up (~130 us at depth 1-2), so opening depth is still 2-3.
  v the previous Hard (1.5 s, 4 games): 3-1 (one on points at 300 plies; the loss started -6 from the random
  opening plies, and the same opening with colours swapped was a win).
  Forced blunders (2026-12-22, Hard v Hard, 3 games, 2 blunders each: the turn losing least of those >= 300 cp
  worse by quiescence alone): every material blunder was taken at once (queen, knights, a pawn); one "blunder"
  was castling (revealing the king, no material) and wasn't punished. Seen in passing: a ~550 cp swing within 2
  plies, unforced (game 3, a pawn chain capture on c3 past the horizon).
- Check extension (2026-12-22, levels with quiescence): negamax at depth 0 with the side to move in automatic check
  searches one ply more (not beyond CHECK_EXTENSION_PLY 16). The game 3 swing above was a knight fork: 17w a4a5?
  b4xc3 and Rxd4 loses to Ne5-f3+ (check on the king known since castling at 13w) then Nxd4: 6 plies, the check
  no capture, so depth 4 + quiescence scored a4a5 best (-14). Now depth 4 sees -364; costs nothing while no king
  is known (the opening). v the Hard before it (1.5 s, 8 games, 2 at a time): 5-3 (4-0 as White; of the losses
  one began -6 from the random opening plies, two were on points at 300 plies).
- "Hard loses as Black" (2026-12-22): no. The engine is colour-symmetric (a game position and its colour mirror:
  same evaluation, turn count, choice and score to depth 3). White won 10 of 12 new-v-previous games, but those
  were 6 openings each played twice, and the 2 random opening plies decide a lot. Self-play at 1.5 s from fresh
  openings: after 2 random plies W 3, B 3, 2 drawn; after 3 random plies (Black moves first) B 7, W 1. Medium
  self-play (2 random plies): B 20, W 9. So match results lean on the openings: few openings mislead.
- Late move reductions: depth >= 3, after the first 3 turns, quiet and not in check: null-window search a ply
  shallower first, full search only if it beats alpha.
- Lazy turns a ply from the end: turns.js `eachLegalTurn(state, options, skip)` is the generator (legalTurns =
  its array); `capturesFirst: true` lists captures before quiet moves; `skip` keys aren't given. Searcher
  `lazyTurns`: the table's best turn (entries now keep `best: { key, move }`) and the ply's killers (also
  `{ key, move }`) played directly with applyMove, then eachLegalTurn captures first. Nodes with >= 2 plies left still
  use cached full lists ordered by evaluation. `potentialChecks(state)` is the late-game PC rule.
- Result (tools/ai-match.js hard medium 4): Hard won 4-0, all mates in 29-60 plies (before these: 1-1, then 3-1
  with quiescence only). Medium now takes 10-20 ms a turn (lazy turns), Hard ~2.6-2.8 s.
- Depth reached: the opening stays at 3 (depth 4 there is ~470k nodes, 26 s: captures between uncollapsed pieces);
  by ply 12 depth 4 is 1.7 s, by ply 60 0.13 s. An opening book (precomputed offline) is the idea for the opening.

## Computer opponent, phase 2: evaluation and search (2026-12-21)
- `src/engine/ai/evaluate.js` `evaluate(state)`: centipawns for the side to move. Material = (since the fix below) the
  full army - each captured piece's average value over its optionBits + promotion gains (P100 R500 N300 B300 Q900
  K0; table by bits), + 25 per extra possible
  king (up to 5), + 4 per step towards the centre (not known kings / known pawns). No move generation.
- `src/engine/ai/search.js` `new Searcher().chooseTurn(state, level, rng)` -> `{ move, score, depth, nodes, ms }`
  or null when over. Negamax alpha-beta, iterative deepening, table (positionKey -> depth/score/bound/best child
  key), 2 killers per ply, ordering: table best, killers, then -evaluate(after). Turn lists cached for nodes with
  >= 2 plies left (leaves would need GBs). Root shuffled by rng (ties vary); STOP thrown on the deadline (checked
  every 64 nodes; first depth always completes). Mate = MATE - ply, found when legalTurns lists nothing.
  LEVELS: easy depth 1 + randomness 150cp; medium depth 2; hard deepen to 8 for 3000 ms. Move 0: always passes.
  `isLate(state)`: side to move's opponent has <= 3 possible kings or <= 6 pieces on the board; only then are PCs
  searched (own side: legalTurns potentialChecks true; opponent: "all"). **Change from the plan**: the human's PCs
  are also only searched late, as early ones cost ~60x (0.5 s a position, 824 turns instead of 111).
- legalTurns: `potentialChecks: "all"` (every attacker only), and each Turn has `key` (its positionKey).
- tests/node/ai.test.js: evaluation, move 0, mates (incl. 06_checkmate's PC mate), free rook, queen not hung,
  legal and no early PCs v random play, same rng same turn. helpers.js `position(turnColor, placed)` (from
  result.test.js) builds fully known positions.
- tools/ai-match.js `node tools/ai-match.js A B games`: Medium beat Easy 6-0 (Medium ~150-340 ms a turn). Hard
  (depth 3 in 3 s, ~30k nodes) v Medium 1-1: **Hard isn't yet better.** Likely the odd depth with no quiescence
  (it ends on its own capture, never seeing the recapture). Next: quiescence (captures only) and better pruning.

## Engine speed-ups for the search: no result, bitmasks, positionKey (2026-12-21)
- `applyMove(state, move, { result: false })` / endTurn `{ result: false }` / `legalTurns(state, { results: false })`:
  skip gameResult (anyLegalMove) after the turn; state.result stays null and a mate is written "+". The search
  treats "legalTurns lists nothing" as the end (gameResult then says mate or stalemate).
- Piece possibilities are numbers: `optionBits` / `promotedBits` (bit i = identity i, layout as before; promotedBits
  0 until promoted). `activeBits()`, `removeBits(bits)`; constants.js `wave2bits`, `ALL_BITS`. `options` /
  `promotedOptions` remain as array getters (options also a setter) for tests and tests/test.html's snapshot
  fingerprint, which must not change; the engine itself never uses them (they allocate).
- entanglement.js `filterMasks(masks)` is the solver on bits (Kuhn with a `seen` bitmask, Tarjan with column ->
  row bit sets); `filterOptionMatrix(OM)` wraps it for 0/1 matrices (tests). `cachedFilter` keys by masks.join.
- position-hash.js `positionKey(state)`: 53-bit number from two MurmurHash3 mixes over each piece's square/flags
  and bits plus turn colour, move 0, checks, PC, en passant. Unlike positionHash it ignores the turn number and
  when a piece was captured (so it's a transposition key). legalTurns de-duplicates by it; turns.test.js's
  brute-force comparison (by positionHash) checks the two agree.
- tools/bench-turns.js (results: false): early ~97 turns at 4.8 ms a position (~20k turns/s, was 13.1 ms), late
  with PCs ~34 turns at 2.5 ms (was 9.3). Profile now: playing moves (getPotentialMoves, findChecks) dominates.

## Computer opponent, phase 1: every legal turn, engine speed-ups (2026-12-21)
- Plan (agreed with the user): 1 legal-turn generator + benchmark; 2 evaluation + alpha-beta search (Node tests);
  3 Web Worker (search pauses every few thousand nodes to read messages: no SharedArrayBuffer on Pages) and a
  `ComputerSession` (same interface as LocalSession/SocketSession); 3b pondering: while the human thinks, search
  their top 3-5 replies (the staged move first), keyed by positionHash, only while the tab is visible, capped;
  4 controller: generalise the multiplayer "opponent elsewhere" code (lock, flip, slide-in), menu with colour and
  level (Easy 1 ply / Medium 2 / Hard timed), step back takes two plies; 5 browser tests.
  The AI declares potential checks only late: opponent has <= 3 possible kings or <= 6 pieces on the board
  (constants); or (2026-12-21) when it's >= WINNING (300) ahead in material and the opponent has <= 6. Always passes on Black's move 0. Considers the human's PCs (all attackers only) at any time.
- `src/engine/turns.js` `legalTurns(state, { potentialChecks = true })`: every legal turn as `{ move, after }`,
  one per resulting positionHash; Not a King first when it can be declared; move 0 a pass (+PCs); each move once
  per legal combination of answers (found by answering `ask` questions no, then yes, as canMoveLegally); PCs on
  each possible king with each attacker alone and with every attacker that can be added in board order. [] when over.
- tests/node/turns.test.js: equals brute force (every answer combination) on every 3rd example-game position;
  PC listing on late positions. random-games.test.js keeps its own fast picker, but every 5th ply (without a PC)
  checks the played turn is in legalTurns, and that legalTurns is [] after mate/stalemate. Listing every turn each
  ply made that test 5x slower, hence not used as the picker.
- Speed (tools/bench-turns.js; superseded by the section above): 9.0 s -> 3.1 s for all example positions. `cachedFilter` in entanglement.js
  (filterOptionMatrix memo keyed by rows as 16-bit numbers, cleared at 100k), `Piece.waves()` table by options
  bits, `Piece.clone()` field by field (add any new Piece field there). Now: early ~97 turns a position at 13 ms
  (~7.4k turns/s); late with PCs ~34 turns at 9 ms. Early PCs are very slow (many possible kings): >1 s a position.
  Remaining cost: endTurn's gameResult (anyLegalMove) ~35%, findChecks, positionHash (JSON) for de-duplication.
  So full-width alpha-beta reaches ~2 plies in about a second; Hard needs good ordering/pruning to get 3.
- Bug fixed: a move given `promotion: true` that can't promote was written `=(QRNB)` (not promoted). rules.test.js.

## start.bat: r restarts the server, open pages reload (2026-12-21)
- start.bat sets `QHESS_RESTARTABLE=1`; with that and a TTY stdin, server.js main puts stdin in raw mode: `r` closes
  and exits 75 if a page is open on this computer (startServer's `hasOpenPage()`: a live reload stream is), or 76 if
  none is, and then the new server opens the browser (2026-12-27). Ctrl+C (`\x03`, raw mode eats SIGINT) stops. start.bat loops on both, adding
  `--no-browser` for 75. Multiplayer games carry on (in the database); single-player ones are in sessionStorage.
- Live reload: startServer `liveReload` (only in that case) serves `/server-start` as an event stream sending the
  process's start time (`retry: 500`), held open; close() calls `closeAllConnections()` so it doesn't wait on them.
  Without liveReload it answers 204 (EventSource stops, no console error). server-address.js `reloadOnServerRestart`
  (the game, games and test pages; not on GitHub Pages) reloads when a reconnect brings a different time.
- Checked: a scratch server restarted as a new process on the same port reloaded the page; the bat loop with a
  stand-in. The real r key in a console window was not tried by Claude (no way to send it a key).

## Move lines half as wide (2026-12-21)
- Every move marker (lines and knight arcs, style.css 7.3 and the theme generator's copy): stroke 2.5 (was 5) of a
  100 square, its dark edge 4.5 (was 9).

## Capture markers translucent (2026-12-21)
- `.destinationCapture::before/::after` opacity 0.5 (style.css 7.3, and the theme generator's preview copy), so the
  piece a capture would take shows through its marker line. The ring stays solid.

## Potential check: the player picks the attackers again (2026-11-27)
- Why: adding every possible attacker in piece order wasn't neutral. One attacker's collapse can rule another out
  (e.g. after `...2b. (KQRP)a6a5(KQRP)`, 3w. c2g6 <f7+>: a2 (diagonal, QB) and f2 (file, QR) can't both attack), so
  the order decided the waves. Now the player decides by choosing.
- State `selectPCAttackers` again (replaces `showPotentialCheck`): after the king, click each attacker
  (controller `selectPCAttacker`); a square with no piece that could still attack cancels the move; the only
  possible attacker is chosen by itself. Pieces certain to attack (every wave) count already, as before, so Submit
  can show straight away. Red arrows from the chosen attackers; the chosen king keeps `.potKing` (every hint
  level), and at Captures the other possible attackers get `.potAttacker` (back 2026-12-26, the user missed it); cancel cursors on the other squares only at Captures (render view `pcAttackers`).
- `selectPCKing(king, attackers)` still adds a given list at once (demo, tests/generate.html).

## start.bat gets Node.js with fnm (2026-11-26)
- A fresh clone needs only start.bat. The node on PATH, if it is the .nvmrc major; else fnm (Fast Node Manager):
  on PATH, else found under `%LOCALAPPDATA%\Microsoft\WinGet` (this window's PATH predates a winget install), else
  `winget install Schniz.fnm` (portable, per user: no UAC). Then `fnm install` (reads .nvmrc) only if `fnm exec --
  node -v` fails (so no network once installed), and the folder of `fnm exec -- node -p process.execPath`
  (`%APPDATA%\fnm\node-versions\v24.x\installation`) goes first on this window's PATH.
- Why: the Node MSI (the old `winget install OpenJS.NodeJS.24`) can't install beside or below another Node:
  on a PC with Node 26 it exits 1603 "A later version of Node.js is already installed". fnm leaves that one alone.
- Not `fnm env` / `fnm use`: they put junctions in `%LOCALAPPDATA%\fnm_multishells` pointing into `%APPDATA%\fnm`,
  and on this PC a junction in LOCALAPPDATA into APPDATA can't be followed (any process, even started by Explorer;
  junctions in LOCALAPPDATA to Temp, or in the profile to APPDATA, work). fnm exec uses the real folder.
- Packages: `npm ci` when package-lock.json is newer than node_modules/.package-lock.json (fresh clone, or a pull that
  changed it); npm ci never rewrites the lock file. A failed install stops before the server.
- node / npm / winget / fnm all run via `call`: a .cmd shim run without it never returns, and its `>nul` sticks.
  start_test.bat = start.bat --open tests/test.html. `.gitattributes` checks *.bat out CRLF (cmd misreads labels in
  LF files); the Write tool writes LF, so re-save it CRLF after editing.
- Tested for real on this PC (Node 26 installed): fnm install by winget, Node 24 through fnm (also with an empty
  FNM_DIR, the `fnm install` path), npm ci, server 200 on Node 24.
- git on this PC is GitHub Desktop's (`%LOCALAPPDATA%\GitHubDesktop\app-*\resources\app\git\cmd\git.exe`), not on PATH.

## Hosted server moved from Render to Railway (2026-11-25)
- server-address.js `HOSTED_SERVER` = `qhess-production.up.railway.app` (the user's Railway service `qhess`).
  render.yaml deleted. No Railway config file: railway.json/toml are deprecated (unread after 2026-12-01, new
  services can't use them), and their replacement `.railway/railway.ts` can't set Wait for CI or sleeping. The
  dashboard settings are listed in README "Online": EU West, healthcheck `/`, Wait for CI (= Render's
  checksPass), domain target port 8000. The wake-on-load logic stays (needed if Railway app sleeping is on).
- The Render service itself is deleted by the user in Render's dashboard, once old pages have stopped using it.

## Checks shown by red arrows only (2026-11-24)
- controller draw `arrows.attacks`: from each attacker to the king of the check / potential check on the side to
  move (findChecks(game, turnColor)), at every hint level, until answered (moved away, blocked, taken, Not a King);
  while declaring (showPotentialCheck) the declared one, also at every level (was Captures only). board-view no longer sets
  `.checkKing` / `.checkAttacker`; their CSS is gone (the theme vars `--piece-checkKing-col` stays for `.potKing`;
  `--piece-checkAttacker-col` and the theme generator's previews of both are now unused). Snapshots re-recorded
  (6 games changed: the outline classes). tests/test.html potential-check test checks the arrows stay, then go.
- They end at the edge of the king's square (board-view arrowPath `toEdge`), so that two don't overlap (2026-12-27).

## Demo: a thought per click, a pointer making the clicks (2026-11-24)
- Script: each ply has one `> click: [place] text` thought per click a player makes for it, in order
  (tour-script.js `plyClicks`: nak, pick, to, pc, king, submit; resign). parseTour errors on a missing/extra/
  out-of-order one; `ply.thoughts = [{click, text, place}]` (no more `thought` / ply `place`). 51 steps now.
- tour.js: `frames` (a note, or one click of a ply) are what Next/Back step; `reach(f)` rebuilds the position after
  frame f (plies before, then the ply's clicks made at once via `makeClick`; a ply's last click = the whole ply),
  `shown` = the frame on the board. Next: thought shows, the pointer (`.tour-cursor`, made in tour.js, fixed to the
  page, style.css 7.7) glides to the square / side button (LEAD_MS 400 + MOVE_MS 700), dips with a ring, and the
  click is made. Next/Back mid-glide settles (click made at once). Bubble anchor per click (`anchorOf`), pointer
  target `targetOf`. tests/test.html "no Surrender" also checks each step says something new.
- The pointer looks like the page's own cursor under its hotspot (`track`, a rAF loop while the tour runs:
  elementFromPoint -> computed `cursor`; a url() cursor (tick, cross) is used as is, "pointer" -> HAND, else ARROW;
  side buttons -> HAND, as they're disabled in the tour). It is `.resting` (faded out) except from a click's start
  until REST_MS after it, so it never covers the bubble or the collapsed pictures. A plain move is submitted by
  clicking its square again (`submitsOnSquare`); a PC or the move-0 pass uses the Submit button.
- Text for beginners: the player sees pictures, not letters (no "its N", "letters", "kNight"). 5w. thinks it sees
  checkmate. A hidden Browser pane stalls transitions/rAF: check the pointer with screenshots, not sampling.

## Cross over squares a picked piece can't reach (2026-11-24)
- Rule: the cross shows wherever a click would cancel, the tick wherever it would submit. In showPartialMove,
  board-view now gives `.cancelOnClick` to squares with no `potentialMove` (a click there puts the piece back),
  only from the Moves hint level (below it the crosses would give the destinations away, as with the PC kings).
  Over the mover's own pieces grab still wins (7.8). tests/test.html restage test checks a3's cross / e4's none.

## Last move: arrow only; tick on the draggable staged square (2026-11-24)
- The last move (in replay, and in multiplayer) no longer outlines its squares (board-view gave them selectedStart /
  selectedEnd); the grey last-move arrow shows it, in replay too (replayPly sets ui.lastStart/lastEnd). draw no longer
  passes lastStart/lastEnd to the view.
- The staged destination's tick cursor was hidden by the drag rule (7.8 `cursor: grab`, more specific) once staged
  pieces became draggable. `.submitOnClick` keeps the cursor in `--submit-cursor`; 7.8 puts it back on
  `.board[data-drag] .boardsquare.submitOnClick`. Crosses still show on empty / opponent squares; over the mover's
  own pieces grab wins (a press there drags). tests/test.html restage test checks e4's tick.

## Docker (2026-11-24)
- Node 24 everywhere: `.nvmrc` (24) is the one place; package.json engines "24.x" + `.npmrc` engine-strict (npm
  install/ci fail EBADENGINE on another major; checked), CI `node-version-file: .nvmrc`, Dockerfile node:24-alpine,
  @types/node ^24. start.bat's fnm reads .nvmrc too. To move: change all four.
- Dockerfile (`npm ci --omit=dev`, runs as `node`, which can't write the files), .dockerignore, compose.yaml (port `${QHESS_PORT:-8000}`, no restart policy). For checking the image by
  hand; development runs on Node (npm start / start.bat).
- start.bat briefly ran Docker (start Docker Desktop, compose up, fall back to Node); reverted to the Node route
  only, with its version check reading .nvmrc. Why: on this PC (Docker Desktop 4.72 and 4.100, Windows Insider
  26300) Docker Desktop crashes on every start after it has been quit: its AF_UNIX socket files
  (Docker\run\dockerInference, docker-secrets-engine\engine.sock) can't be removed or renamed (error 1920); a reboot
  doesn't help. Renaming both folders aside with Docker fully quit lets one start (15 s). Keep start.bat CRLF
  (`grep -c $'\r'` in Git Bash reports 0 regardless; check with od -c).
- (Hosting moved to Railway 2026-11-25, above; render.yaml is gone.) pages.yml builds the
  image and curls / from it (`--retry-all-errors`: Docker's port proxy gives an empty reply until the server listens).
- server.js: env `QHESS_NO_BROWSER` (= --no-browser, set in the image); `QHESS_LAN_ADDRESS` (comma list) replaces
  `lanAddresses()` (in a container they're the container's 172.x ones, so join links were wrong); SIGTERM/SIGINT
  close the server and exit (Node as PID 1 ignored them: docker stop took 10 s, now 1 s).
- Checked by hand: image builds, page 200, server/ 403, tests/test.html 22/22 (multiplayer included) in the container.
  The image serves no-store like the local server, so it doesn't need deploy/stamp-versions.js.

## Robustness: CI checks, random-game tests (2026-11-22)
- pages.yml runs typecheck, `npm test`, then `npm run test:browser` (tests/browser/run.js: starts the server on a
  free port, Playwright Chromium opens tests/test.html, presses Run tests, waits for `window.testResults`; prints
  the rows that didn't pass, exit 1 on any failure or page error). Locally it needs `npx playwright install chromium`
  once. Not yet seen running on GitHub (nothing pushed); Linux fonts could matter to the page-feature checks.
- jsconfig also has noUnusedLocals/Parameters, noImplicitReturns, noFallthroughCasesInSwitch.
- tests/node/random-games.test.js: 100 seeded random games (mulberry32, as generate.html) of up to 80 plies straight
  through the engine. Each turn is picked from every move x every en passant/promotion/castle answer (with Not a King
  when it can be declared), sometimes with a potential check on a random king and random attackers. Every ply
  checks: board and piece lists agree, no piece is nothing, each army completable and already fully collapsed
  (filterOptionMatrix changes nothing), trying moves never changes the original, replaying the written line gives
  the same position and line, no "couldn't be played" faults; the game goes on exactly while a legal turn exists.
- It found a bug, fixed: pcMoveText wrote findChecks' attackers, which for an already-collapsed king are every piece
  that *might* attack it; replaying the line then collapsed them (a different position). Now it always writes the
  pieces certain to capture the king (getCertainMoves). The UI never hit it (it adds every possible attacker).

## Type checking, no build step (2026-11-22)
- Still plain JS served as-is; `npm run typecheck` runs `tsc -p jsconfig.json` (checkJs, noEmit, **strict on except
  noImplicitAny**) over src/, server/, deploy/, tools/ and tests/node/. Keep it at 0 errors. vendor/qrcode.js is
  `@ts-nocheck`. noImplicitAny stays off: it would mean a JSDoc type on every parameter (~500).
- `GameState` (state.js typedef) is on every engine function taking `state`; `pieceAt(state, coords)` (state.js) is
  the board lookup where there must be a piece (throws if empty). controller.js: `UiState` (the ui.state names: a
  typo in setState is an error), `MultiplayerView`, `Drag`; `committed` / `game` are GameState.
- Null rules: variables that start null say their type (`/** @type {X | null} */`); the page's elements are cast to
  HTMLElement where looked up (dom.js / tour.js / modals.js `$`). tour.js `steps` is [] when not running (was null).
  Fields of a class are set in its constructor (SocketSession, TestClient state/moves), not only in a method.
- Types are JSDoc. protocol.js has `Move`, `ClientMessage`, `ServerMessage` (and Square, Color, HintLevel):
  socket-session.js `send` / `request` and rooms.js `send` / `broadcast` / `moveMessage` only take those.
  game.js startMove's result is one flat type (ok, error?, movedIntoCheck?, ...). dom.js casts the elements whose
  properties are used (inputs, buttons, the link, the textarea); event targets are cast to Element where `closest`
  is used. server.js tracks heartbeat answers in a WeakSet `alive` (was `ws.isAlive`).

## Potential check: attackers automatic, arrows (2026-11-21; picking restored 2026-11-27, above)
- Add PC -> choose the king -> **every** piece of the mover's that could attack it attacks it (controller
  `selectPCKing(king, attackers = choosePCKing's list)`: addPCAttacker each, skipping any an earlier collapse ruled
  out; into check -> invalidMoveIntoCheck). The state after is `showPotentialCheck` (was `selectPCAttackers`, the
  one-at-a-time step, now gone with `highlightPCAttackers`, `highlightPotAttacker`, `.potAttacker`); any click
  cancels, Submit submits.
- At Captures: a red arrow from each attacker to the king (`arrows.attacks` from controller draw ->
  board-view `.arrow-attacks` group, rebuilt each draw; style.css 7.9 `#f44`); attackers get no `.checkAttacker`
  outline in that state (real checks still do). Below Captures: no arrows, and choosing the king shows no `.potKing`
  highlights nor cancel cursors (they'd give the candidates away); the flags are still set (generate.html reads them).
- The demo passes its scripted attackers (`selectPCKing(move.pcKing, move.pcAttackers)`). tests/generate.html picks
  attackers the old random way on an engine copy (board order, same rng use) so seed 5 still makes
  01_short_opening.txt, then passes that set.
- tests/test.html "potential check: every possible attacker attacks, with arrows at Captures".

## Re-staging a move before Submit (2026-11-21)
- While a move is staged (`STAGED_STATES`: showCompleteMove, invalidMoveIntoCheck) its piece can still go
  elsewhere. controller `restageSquares()` = the start square + the piece's other destinations in `committed`.
  Click: one of those squares -> cancelTurn, then showCompleteMove there (slides), or for the start square
  showPartialMove (picked up again). The staged square still submits (the user's tick); anything else cancels.
  Board-view gives restage squares no cancel cursor (view.restage).
- Drag: DRAG_STATES includes the staged states. On activating, the staged move is saved in `drag.staged`
  ({game, turnMove, start, end, state}); a press on the staged square drags from the piece's own start
  (`drag.pressed` is where the ghost is copied from, before the redraw); cancelTurn. A drop on a destination stages
  it; on the start square, picked; elsewhere or Esc, `putBack(staged)` restores the staged move. Pressing another of
  the mover's pieces drags that one (the staged move comes back on a miss).
- tests/test.html "restage: a move not yet submitted can go elsewhere".

## Move pattern pulses: on branch `pulsing-move-pattern` (2026-11-21)
- An experiment, kept off main at the user's request: instead of the static lines/arcs, the picked piece's ways of
  moving pulse out from it to the board's edge (through pieces), and a knight's two rings of dashes turn opposite
  ways on its hop squares. Engine `getMovePattern`, board-view `drawPattern`, style.css 7.9 (speeds in
  `--pattern-ray-time` / `--pattern-ring-time`). main keeps the static markers (7.3).

## Two move arrows (2026-11-21)
- The last move and the move being made (once it has a destination, dragged or picked) now show together, styled
  apart: controller draw passes `arrows: {last, current}`; board-view `drawArrows` keeps `<g class="arrow-last">`
  (under) and `<g class="arrow-current">` in the one SVG, each an edge + line path. style.css 7.9: `.arrow-last`
  is grey (#999 line) at 0.6 opacity (dashed was tried first; the user preferred grey), the current one solid white. tests/test.html "move arrows" checks both.
  (Supersedes the single `arrow` in "Move arrow" below.)

## Knight markers: arcs round the knight (2026-11-21)
- A knight's hop (odd classes) is now a thin arc, not a dot: part of the circle centred on the knight through the
  destination's centre (r = 223.6 of a 100 square, the knight's distance), to show knights move by distance, not
  direction. One mask per class (`--marker-arc1`..`15` + `-edge`, style.css 7.3), circle centre = the source
  square relative to the destination; the 8 arcs together nearly close the circle. Rows/files reverse in Black's
  view but squares don't, so `.board.flipped` turns the knight markers' ::before/::after 180deg. Theme generator
  matches; tests/test.html checks g1->f3's arc.

## Move markers: thin lines again (2026-11-21)
- The chevrons are gone (the user preferred the old green stripes): a line move's square gets a thin (5 of 100),
  hard-edged (crispEdges, square caps) line right across it along the move's axis, so a slider's moves join into
  a ray. Four fixed masks in style.css 7.3 (`--marker-line-{up,across,ne,nw}` + `-edge`, 9 wide, under it in
  #000a): 8/16 up, 4/12 across, 2/10 NE, 6/14 NW. Knight dots unchanged (since replaced by arcs, above); captures
  keep their colour and ring. No rotation any more (`--bearing`, `--marker-flip` removed): a line looks the
  same from Black's side. The theme generator's preview CSS matches. tests/test.html "move markers" checks the
  masks.

## Hint Level (2026-11-20)
- Settings tab "Hint Level", four buttons (settings.js `hintLevel`, a remembered choice; values protocol.js
  `HINT_LEVELS`): **none** (no markers; pieces keep their start-of-turn types until Submit, and the staged move is
  written without its "(...)" types), **collapses** (collapses shown, no markers), **moves** (markers, no capture
  colour), **captures** (everything, the default = the old behaviour).
- controller `hintLevel()`: the demo always "captures"; a multiplayer game uses `ui.multiplayer.hintLevel` (the
  server's), else `ui.hintLevel`. draw passes `hintLevel` and `hideCollapses` (none, live, not a waiting state).
  board-view gates `.destination` / `.destinationCapture` on it and, with hideCollapses, draws each piece with
  `typesBefore` (its waves in view.before, unless the move gave it a new type: promotion). Dragging
  shows the collapses over a legal square at every level but **none** (2026-12-28, the user's choice: at "collapses" it
  should feel the same as at "moves", just without the markers); at none, dragging shows no outline, arrow or collapse. A click on a
  square it can't reach just puts it back, as before.
- Multiplayer: `create {color, hintLevel}` (default captures; bad value -> bad_request), kept on the record,
  sent in every `welcome`; SocketSession info().hintLevel. render.js drawSettings shows the level in use; the
  player's own level is back after the game.
- Changing a multiplayer game's level needs the opponent's OK (like rewind): the Hint Level slider sends
  `hintLevel {level}` (main.js catches its events before settings.js, so the player's own setting is untouched);
  server sends `hintLevelAsked {level, by}` to both (again on resume), then `hintLevelEnded {level, by, result}`
  (protocol.js HINT_CHANGE: agreed / declined / cancelled; agreed sets record.hintLevel). A new request replaces
  an open one; moves don't end it; before anyone has joined it applies at once. `hintLevelAnswer {agree}`,
  `hintLevelCancel` (asker only). SocketSession requestHintLevel / answerHintLevel / cancelHintLevel,
  info().hintRequest `{level, mine}`.
- The asked player gets status-view HINT_ASKED (Agree / Decline in the side buttons; a rewind request comes
  first). The asker plays on; the Settings tab's slider stays at the asked level, with a note and Withdraw
  (sliding back to the game's current level withdraws too). It is disabled only in the demo or while not connected.
- Tests: server.test.js / socket-session.test.js; tests/test.html "hint level: what each level shows before
  Submit" and "hint level: a multiplayer game plays at its creator's, changed if the opponent agrees".

## Move arrow (2026-11-20)
- A light line arrow over the board (the user wanted a single line, not a wide arrow): a 2px white line with a
  two-stroke head on a 4px black one (`.arrow-line` over `.arrow-edge`, the same path). It shows the move being made once it has a
  destination (staged, or a dragged piece over a legal square), otherwise the last move played (`ui.lastStart` /
  `lastEnd`: the opponent's, or your own after Submit; the ply shown while replaying). None at a new game or move 0.
- controller draw passes `arrow`; board-view drawArrow keeps one `<svg class="move-arrow">` (viewBox 8 x 8, a square
  per unit) as the board's last child, outside the squares, so the view snapshots don't see it. style.css 7.9 places
  it past the padding and coordinate strip (calc with `--coord-strip`, so it slides with the strip), and turns it
  180deg in Black's view; `.board` is now position: relative.
- tests/test.html "move arrow: the last move, or the one being made".

## Move markers: chevrons and dots, captures in their own colour (2026-11-20; chevrons replaced 2026-11-21)
- Replaced the green stripes / rings (style.css 7.3). board-view adds `.destination` + `.destination{1-16}` (the
  controller's bearing, 16 = up the board) and `.destinationCapture` when an opponent piece is on the square (not
  en passant). Even bearing: a chevron turned `--bearing` x 22.5deg; odd (knight hop): a dot, both drawn at
  `--marker-size: 33%` of the square (the user found full size too big and bold). Drawn as ::before
  (dark #000a edge) + ::after (colour), each an SVG mask (`--marker-*` on :root); no ring except on captures (3px
  `--piece-capture-col`). Black's view: `.board.flipped { --marker-flip: 180deg }` (flipped is a re-layout, not a
  turn). Shapes as in the old mockup (deleted, tools/move-markers-mockup.html).
- New theme variable `--piece-capture-col` (in every theme, REQUIRED in themes.test.js): #da0b9c Dark Distinct and
  eddie1, #ff4fd8 Dark Simple, #c0137a both light themes (best magenta contrast against each theme's squares/boxes).
- Theme generator: "Captures" picker (default #da0b9c), generated hue 295-325 (magenta); the side-to-move colour no
  longer uses magenta (amber-yellow or cyan only). Its preview CSS copies the new 7.3; its 14 square states now show
  up / right / diagonal / knight hop / capture / knight capture.
- tests/test.html "move markers: direction, knight hops, captures".

## Drag-and-drop moves (2026-11-20)
- Press one of the mover's pieces and move 4px (mouse) / 8px (touch): it's dragged (state `dragging`). A copy follows the
  pointer (`.piece-lifted`, a 7.5 ghost; drawn above a finger) and the start square is faded (`.dragOrigin`). Over a
  square it can move to, that square gets the green outline (`.selectedEnd`), and the pieces, copy included, show the
  move's collapses without moving (startMove on a clone, then controller collapsedInPlace); prompt "Drop here, then
  Submit". (Until 2026-12-28 the piece snapped into the square; the user is trying it without.)
- Drop on a destination = clicking it (showCompleteMove): **the move still waits for Submit / Add PC** (the user
  wanted that stop kept). An ambiguous move (en passant / promotion / castle) shows no position while hovered (prompt
  names the question) and asks on the drop; a move into check shows the check and drops into invalidMoveIntoCheck,
  as a click does. Back on its own square: stays picked (showPartialMove). Elsewhere, Esc, pointercancel: clear.
- controller.js "Dragging a piece": window pointer listeners while pressed (no pointer capture); `ignoreClick`
  swallows the click a release can make (reset by the next pointerdown); setState to any other state ends a drag
  (e.g. a multiplayer catch-up). draw passes the hovered move's state as `game`, plus `drag` and `draggable`.
- board-view sets `data-drag` on the board (whose pieces can be dragged); style.css 7.8 gives those squares
  `touch-action: none` + grab cursor via `:has` (squares' classes unchanged, so the view snapshots still hold).
- tests/test.html "drag: a dropped piece waits for Submit" drives it with synthetic PointerEvents.
- The Browser pane's click/drag tool loses a press that lands right after the mouse moves onto a piece in "clear"
  (the hover preview redraws the square first; older than this feature). Hover first, then drag, when testing there.

## Ruled-out types shown faded until Submit (2026-11-19)
- While a turn has changes not yet submitted (a staged move, Add PC attackers, Not a King), every piece also shows
  the types it has lost since the start of the turn, faded and grey (`.glyph-lost`, style.css 7.4: opacity 0.3 +
  grayscale), in their places in its 3x2 grid; a piece the move collapses keeps its grid until Submit. That includes
  army-adds-up losses on other pieces (e.g. the second known knight fades N on the side's other pieces).
- Stepping through the history shows the same for the ply that led to the position shown: replayPly keeps
  `beforeLastPly` (a clone of the state before it; setup clears it), and draw passes it as `before` while replaying.
- controller draw passes `before: committed` (beforeLastPly while replaying); board-view `lostTypes` compares each piece's
  waves with `before.pieces[color][i]`; glyphs.js waveHTML(waves, color, lost). The theme generator's preview has the
  same rule, shown on the second piece of the Pieces board's last row.

## Multiplayer rewind (2026-11-19)
- Stepping back in a multiplayer game now offers **Resume from here** (button1; "Back to game" moved to button2) once
  the opponent has joined. It asks the opponent to take the game back to the position shown.
- Protocol (protocol.js): `rewind {keep}` (keep = moves to keep, 0 <= keep < moves; replaces any open request),
  `rewindAnswer {agree}`, `rewindCancel` (asker only); server sends `rewind {keep, by}` to both (again on resume)
  and `rewindEnded {keep, by, result}`, result agreed / declined / cancelled / moved (any move played closes it).
  On agree the server truncates the moves, saves, sends `sync` then `rewindEnded`. Requests live on the room only
  (not the store).
- SocketSession: requestRewind / answerRewind / cancelRewind, info().rewind `{keep, mine, undo}`, events
  rewindAsked / rewindEnded (+ a non-fatal message). The asker can't submit a move while their request is open.
  sync now drops a pending move whose seq isn't the next one (it was played, or rewound away).
- Controller: the asked player is jumped to the position (showPosition) with the prompt "Your opponent wishes to
  rewind to the position shown, undoing N moves. Agree?" and Agree / Decline; the asker sees "Waiting…" with
  Withdraw (+ Back to game while replaying). Agreed: both go back to the live game; declined: the asker stays where
  they were looking. Status overrides in status-view.js REWIND_ASKED / REWIND_WAITING.

## Demo play-through (2026-11-19)
- Info tab "Watch the demo", and offered once (choice dialog, localStorage `qhess.demoOffered`) to a player with no
  saved game. Steps through a short scripted game with thought bubbles; bar under the status bar: Back / Next /
  Play from here / Exit (keys ← → Esc; the History tab's < > step it too).
- Script: `src/client/tour-text.js` (a JS module so it's versioned with the scripts on deploy), format in
  `tour-script.js` (`parseTour`): plies exactly as the engine writes them, `# [@sq] note` steps, `> thought` per ply
  (required), `? sq TYPES` / `? pc sq` checks. tests/node/tour.test.js plays every ply, checks it's written back
  identically, runs the checks, and that a collapse, PC, Not a King, a capture, castling and mate appear.
- The game (10 plies; the user's own) teaches one idea at a time: collapses first (1w. Nf3 -> N, 1b. f7xa2
  -> QB, 2w. a1b3 the second knight so no other White piece is N), then potential check (2b. g8xb3 <b2+ b3 g7>
  makes b3 Q and g7/a2 B; 3w. Not a King on b2; 3b. f8xf2 rook <f1+>; 4w. f1g1 steps out instead, KQR), then mate
  (4b. O-O makes the king known; 5w. g2xg7# : g1 guards g7 up the file). Move 0 is passed, PC explained later.
- `src/client/tour.js` never draws the board: Next acts a ply out through the controller's own calls (showPartialMove,
  showCompleteMove, sideButton1Action for Add PC / Not a King, selectPCKing/Attackers, sideButton2Action), 1.2s per
  stage, flashing the side button it "presses" (.tour-press); so theme, highlights, prompts and slide animation are
  the game's own. Back/jumps use restoreGameHistory. If acting ends on a different line than the script, it warns
  in the console and shows the ply as written.
- controller `ui.tour`: board clicks/hover and side-button clicks ignored, record not saved, pcRule forced on,
  jumpToPly ignored. Exit restores the game saved at start; Play from here keeps the shown position. Reset, Import,
  multiplayer Create/Join stop the tour first. Not available in multiplayer.
- The demo always shows the coordinates (its thoughts name squares): settings.js `holdSetting("showCoords", true)` on
  start, `holdSetting("showCoords")` on stop. A held switch shows the value, is disabled, and the player's own value
  comes back when let go (Reset Settings meanwhile sets that to the default). tour.js re-places the bubble on the
  board's `--coord-strip` transitionend (the squares shrink as the strip slides in). tests/test.html "demo: the
  coordinates always show".
- No Surrender in the demo (status-view.js `SURRENDER` is null when `ctx.tour`): it flashed up before and after
  every acted-out move, as the states before a move is staged offer it. tests/test.html "demo: no Surrender between
  its moves" (fails without the fix).
- Bubble (style.css 7.7): beside the anchor square (left of it on the right half, right on the left half), white /
  black border from `--piece-wK` / `--piece-bK`; narrator notes centred unless `@sq`. Follows resize and Black's view.
- The game's own Checkmate banner shows on the mating ply; the tour clicks it away for the notes after it.
- Left: the bubble can still cover a square the thought is about (e.g. e7 in 1b.); no auto-play.

## Surrender, and no Add PC on a known king (2026-11-13)
- Until a move is staged (clear / highlightPotentialMoves / showPartialMove), sideButton2 reads **Surrender**;
  it asks first (choice dialog), then submits a turn `{ resign: true }`. Not offered at Black's move 0.
- Engine: a resign turn sets `state.result = "resigned"`, writes the ply `12w. resigns`, and does not pass the turn,
  so (as with checkmate) the side to move lost. parseMoveText reads it back; server cleanMove and plainMove carry it.
- Add PC is hidden once the opponent has a collapsed (pure "K") king on the board: status-view `hasCollapsedKing`.
  UI only: the engine still accepts a PC on a known king, because example game records contain such PCs.

## Board themes: one file each in themes/ (2026-11-18)
- (The choices, ids and defaults: see "Themes: page x board x pieces" at the top, which replaced the one list of 2026-11-18.)
- A theme is a CSS file in `themes/` with one rule, `.qhess-theme { … }`, setting every variable listed in style.css
  1.1 (tests/node/themes.test.js checks). One colour per side = all six of a side's `--piece-*` the same.
- themes.js `loadThemes` (awaited at the top of main.js) fetches the files and puts each rule under
  `[data-board-theme="{id}"]` in one <style>; applyTheme sets data-board-theme and data-theme (page) on <html>.
- Piece symbols are drawn by CSS `::before` (glyph spans are empty), so a theme can choose White's symbols.

## Theme generator (2026-11-18)
- `tools/theme-generator.html`: standalone page (works from file:// or the server). A picker + hex field + lock per
  board colour (squares, border, boxes, 12 piece colours, 2 side colours, 5 highlights), a preview that repeats the
  board CSS of style.css 7.1-7.4 (keep in step if those change), contrast numbers per colour, Generate (best of up
  to 400 random candidates scored against contrast targets; locked colours kept, others fitted to them; highlight
  hues kept to their meanings: check red, moves green, captures magenta, attacker blue-violet, side-to-move amber or
  cyan).
- Export writes a theme file (named from the theme name). Part of the theme: the style toggle, **Simple** (one
  colour per side, no boxes, White in outline, as Dark/Light Simple) or **Distinct** (a colour per type, filled
  symbols on boxes) - colour by type and boxes always go together, by the user's choice - and Light page ->
  `--theme-page`.
- The style decides what is checked and generated (`unusedGroups`): only exported colours are checked (the others
  dimmed); in Simple pieces and highlights are measured against both squares, both squares are made dark or both
  light, and the two side colours must differ (contrast 1.6, a score-only check).
- Import (button or drop a file): first value of each board colour variable, `--theme-name` (or the old
  `--custom-theme-name`) and `--theme-page`; Simple if the pieces are one colour per side, White is in outline or the
  boxes are transparent, else Distinct; transparent values are skipped. Keeps colours it doesn't find and the locks,
  and reports found / needed for that style. The Simple themes round-trip exactly (the Distinct ones differ only in
  --glyph-shadow, which export always writes as 1px 1px 3px #0008). State in localStorage `qhess.themeGenerator`.
- Its preview fits the window without scrolling (the pickers scroll): the preview is a size container and the square
  size comes from measured layout constants (in its CSS comment), with the 14 square states 7 or 5 to a row by the
  container's aspect ratio. Below 760px wide it stacks and scrolls instead.
- The server's PUBLIC list includes themes/ and tools/.

## Theme generator: colour-blind safe (2026-11-19)
- Top-bar switch **Colour-blind safe** (saved with the generator's state). When on: every contrast check also runs on
  the colours as seen with protanopia, deuteranopia and tritanopia (the number beside a colour is its worst, its
  title says which vision), plus "look apart" checks (OKLab deltaE x100): each side's six type colours >= 5
  (Distinct only; types also differ in shape) and the five highlights pairwise >= 8. A report under the pickers
  lists what isn't met. "View as" toggles (Normal / the three) filter the preview with SVG feColorMatrix filters.
- `tools/colour-vision.js`: classic script (file:// still works) setting globalThis.ColourVision: Machado 2009
  matrices at full severity on linear RGB (passing dichromacy covers the milder, commoner anomalies), simulate,
  deltaE (OKLab), svgMatrix; both memoised. tests/node/colour-vision.test.js.
- Generate steering when on: fit uses worst contrast over all visions; each piece type's lightness is chosen
  (greedy, random type order) to look most different from that side's types already chosen while keeping contrast
  (apartFrom); highlights likewise, check and moves first, wider lightness range, and the side-to-move colour tries
  candidate hues. Measured (with four highlights, before captures): ~18% of Distinct and ~46% of Simple pass at ~25 ms each;
  Generate stops at the first pass or after 2.5 s (typically 20-150 ms). Off: unchanged.
- Not covered: achromatopsia (total colour blindness, very rare).

## Deploy: versioned scripts on GitHub Pages (2026-11-18)
- Pages sends `max-age=600` on every file, each cached on its own, so after a push a new index.html could run with an
  old cached module (seen: modals.js looking for the removed Theme button).
- `.github/workflows/pages.yml` (push to main): npm ci, npm test, copy the repo to `_site`, `node
  deploy/stamp-versions.js _site`, deploy. The stamp versions the scripts with `?v=<sha256 prefix>` (Pages ignores
  the query), and stamps main.js's script tag and style.css. (Since 2026-12-21 one site-wide version on every
  relative import, not an import map: see that section.)
  The repo's index.html is never stamped. Needs Settings > Pages > Source = "GitHub Actions" (the user's to set).
- Left: index.html itself can be up to 10 minutes stale (an old page may then fetch a newly changed module).
  Data (themes/*.css) is fetched with `cache: "no-store"`.

## Board highlight colour (2026-11-17)
- `--piece-selectedStart-col` (side-to-move ring, hover, chosen start) is cyan `#3fd6e8` in the dark themes and teal
  `#0b8a9e` in the light ones (was dark amber, lost on the brown Pillbox board). The rings are inset box-shadows, painted
  under the pillbox boxes, so only the ~2px gap round the boxes shows them.

## Known, not fixed (from the review of PRs #8/#9)
- Pillbox: same symbol shapes for both sides, so with colours by type the sides are told apart mainly by the pill.
  Since 2026-11-17 the pills are solid and set per mode (dark: warm brown / navy behind the bright palette; light:
  ivory / cool grey behind the deep palette), every piece colour at least ~3.1:1 on its pill. In dark mode the sides
  differ mainly by hue: a lighter White pill drops White's blue and orange-red below 3:1. The user wants the pills
  alone to tell the sides apart (no rims or other extra markers).
- (Fixed 2026-11-17: pills overflowed squares. Piece divs are now a CSS grid filling the square (3x2 uncollapsed, 1
  cell collapsed) and each `.glyph` is a flex box filling its cell, so pillbox draws rounded rectangles that tile the
  square. `--uncollapsed-size` sets the uncollapsed symbol size per theme. waveHTML writes exactly six cells, an
  empty `<span>` for each impossible type: `&nbsp;` text merged into one grid cell and squeezed/shifted the rest.)
- Nothing shows a bishop's square colour any more: not the board, nor (since 2026-11-19, at the user's request) the
  captured list, which shows a plain bishop symbol. piece.wavesWithBishopColor is kept (rules.test.js uses it).
