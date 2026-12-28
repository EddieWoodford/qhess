# Qhess: Quantum Chess

Quantum Chess is the idea that every piece on the chess board, initially, could
become any piece - they are in superposition. As pieces are moved, their
options collapse, so by the end of the game, each player has a normal
demographic of pieces. Further reading: http://wiki.thorx.net/wiki/QuantumChess

The rules are in [Chess Variant Rules and How to Play.md](docs/Chess%20Variant%20Rules%20and%20How%20to%20Play.md).

## Running it

For development, run the server with [Node.js](https://nodejs.org/) on this computer:

```
npm install
npm start
```

On Windows, double-clicking `start.bat` does the same, and the first time it installs what is missing:
the Node.js version in `.nvmrc`, with [fnm](https://github.com/Schniz/fnm) (installed with winget, no admin
prompt), kept apart from any other Node.js on the computer; then the npm packages. After a `git pull` that
changes the packages, it installs them again.

This starts the Qhess server and opens the game at http://localhost:8000/. The window also prints an
"On your network" address that other devices on the same network can open.

Versions: the Node.js major version is in `.nvmrc` (24), and `package.json` "engines" with
`engine-strict` in `.npmrc` makes `npm install` refuse any other. CI and the Docker image use the same
one, and `package-lock.json` pins every package, so this computer, CI and Railway run the same Node.js and packages.

To check the image the hosted server runs (CI also builds it on every push): `docker compose up --build`,
then open http://localhost:8000/. The container can't see this computer's network address, so for a
friend's join link set `QHESS_LAN_ADDRESS` (e.g. in a `.env` file: `QHESS_LAN_ADDRESS=192.168.1.20`);
see compose.yaml.

Single player (both sides on one screen) is the default and needs nothing else.

## Playing a friend (multiplayer)

1. Open the menu (☰, top left) and the **Multiplayer** tab (🌐).
2. Choose White, Black or Random, and press **Create game**. You get a code like `TIGER-42`.
3. Your friend can join in any of three ways:
   - **The code**: read it out or send it. They open the game from the server's address, go to the
     Multiplayer tab, type the code (case and spacing don't matter) and press **Join**.
   - **The link**: **Copy link** (or **Share…** on a phone) and send it. Opening it joins the game
     and goes straight to the board.
   - **The QR code**: they scan it with their phone's camera, which opens the link.

   On a page opened as `localhost` (start.bat), the link and QR code use this computer's network
   address instead, which the server gives the page (`/network-address`).

Your own side is always at the bottom of the board. The board is locked while it's your
opponent's turn. The line above the prompt shows the code, your colour, and any connection
problem.

If a connection drops (Wi-Fi blip, laptop lid closed, page reloaded), the page reconnects by
itself and catches up; the other player sees "opponent disconnected" until it's back. A move
made while disconnected is sent once the connection returns, and is never played twice.
**Leave game** ends the game for both players. A game being played carries on after the server restarts.

Nobody needs an account, and anyone with a code can join a game that is still waiting for
its second player. Until that second player has made a move, joining again with the code takes
their seat over: a phone often opens a link in the messaging app's own browser first, and then
again in its real browser. The creator's seat is never taken.

## Accounts and rated games

Signing in (the **Account** tab: Google, Microsoft or a code by email) keeps track of your games and gives you a rating. The server keeps a
made-up name you can change, and a scrambled id, but no real name or email address; `privacy/` says exactly what. It works at the
server's own address (Railway), not on the GitHub Pages copy. Setting it up:
[docs/ACCOUNTS_SETUP.md](docs/ACCOUNTS_SETUP.md). Without that there is no Account tab.

While signed in, the Multiplayer and Computer tabs offer a **Rated game**. All of them change one Elo rating, which starts at 1000:

- both players must be signed in, or one is the computer (which then plays on the server, not in the page)
- no rewinding, and the hint level is fixed once both are there
- leaving loses, and so does being disconnected for 5 minutes, or taking over 15 minutes for a turn
- a game that stops before both sides have moved doesn't count
- winning against the computer with exactly the same game again doesn't count

## Online

The page is hosted on GitHub Pages, and the multiplayer server on Railway
(https://qhess-production.up.railway.app). Both update by themselves when `main` is pushed to GitHub.

- Single player runs entirely in the browser, so it works straight away.
- A page opened from GitHub Pages uses the Railway server for multiplayer
  (`src/client/server-address.js`), and wakes it as soon as the page loads, in case it is
  asleep (Railway's app sleeping); until it has started, the Multiplayer tab says the server
  is starting. The games being played are kept in the database, so they carry on after a sleep, restart or deploy.
- `.github/workflows/pages.yml` deploys the page on each push to `main`, once the tests pass (the repo's
  Settings > Pages > Source must be "GitHub Actions"). The deployed copy of `index.html` is stamped with each
  script's and the stylesheet's version (`deploy/stamp-versions.js`): Pages lets browsers keep files for 10 minutes,
  and without the versions a new page could run with an old cached script.
- `.nojekyll` tells GitHub Pages to serve the files as they are.
- Railway runs the `Dockerfile`'s image. Its service (`qhess`) is set up in the Railway dashboard only, as
  there's no config file: source this repo's `main`, region EU West (Amsterdam), healthcheck path `/`,
  **Wait for CI** on (so it deploys a push only once `pages.yml` passes; the workflow also builds the image and
  checks that it serves the page), and the generated domain's target port 8000 (the image's `PORT`).

## How it fits together

```
src/engine/    the rules: pure JavaScript, no page code. Used by the page AND the server.
src/client/    the page. controller.js runs the click flow; *-view.js draw it.
               session.js       LocalSession: a game played on this screen
               socket-session.js SocketSession: a game played through the server
               server-address.js which server multiplayer uses
               join-link.js     join links and their QR codes (vendor/qrcode.js draws them)
src/shared/    protocol.js: the messages between page and server
server/        server.js: serves the files and the websocket (/ws)
               rooms.js:  the referee. Checks every move with the engine.
               store.js:  where the games being played are kept
               accounts.js, users.js, names.js, oidc.js, email-codes.js: signing in, and who the players are
               ratings.js: Elo.  bots.js, bot-worker.js: the computer in rated games
               archive.js, games-api.js: every game played, saved for the games page (games/, src/client/games-page.js)
               codes.js:  join codes
```

Only moves cross the network, never game states. The server replays each accepted move with
the same engine and sends it to both players, along with a fingerprint of the resulting
position so a page whose copy has drifted can ask for the whole game again.

### Saved games and the games page

Every game played is saved, move by move: online ones by the server, single-player and computer ones sent to it by the
page (`src/client/game-log.js`). Rewinding and playing something else makes a branch of the game, and leaves the
original as it was. They are kept in a SQLite database (`server/archive.js`): `data/games.db`, or wherever `QHESS_DB` says.

The games page, `/games/` (on GitHub Pages too, reading the Railway server's games), lists them all with their dates,
branches nested under the game they left. Each opens at its end, to step back through; Resume from here plays on from it as
a new branch. The History tab's **Share** button copies the same address (`?game=<id>`), adding the move being shown when that isn't the last (`&move=40w`), to open there. There is no password: anyone who opens the page sees every game, without who played. Someone signed in can also see just their own.
Games started from `start.bat` are saved on this computer, not on Railway.

On Railway the service needs, besides the settings above:

- a **volume** mounted at `/data` (without one the games are lost at each deploy, the games page says so, and nobody can sign in)
- the variables `QHESS_DB=/data/games.db` and `RAILWAY_RUN_UID=0` (the image's own user can't write to a volume)

## Tests

```
npm test
```

runs the command-line tests:

- every example game in `example_games/` replayed through the engine, checked against
  `tests/snapshots.json` after every move
- the rules the example games don't reach: en passant, promotion, potential check, castling,
  checkmate and stalemate, and moves that aren't moves at all (as a network or a pasted
  history could send)
- the army collapse, checked against trying every assignment by brute force
- reading the move history, including text typed or pasted by hand
- the same games played through the real server by two scripted players, one colour each
- the multiplayer edge cases: out-of-turn and illegal moves, bad codes, a full game, dropped
  connections, resent moves, a second tab taking over a seat, joining again before the
  joiner has moved, leaving, and abandoned games
- the page's SocketSession against the real server, including reconnects and lost messages
- accounts, against pretend Google, Microsoft and email services, and rated games, with short time limits
- join links: made, read back from the address, and their QR codes read with a real QR reader

`start_test.bat` opens the browser test page (press **Run tests**). It replays the example
games through the real page and checks what it shows, and has two copies of the page play a
multiplayer game against each other, with one reloading part-way through. It also checks a game
with the Potential Check switch off, reloading a saved game, and that Edit / Import refuses moves
that can't be played without losing the game. It starts the game page with the Settings tab's switches at
their defaults, which also resets any your browser had remembered for that server.

`serve.ps1` is the old PowerShell file server. It still works for single player without
Node.js, but not for multiplayer.
