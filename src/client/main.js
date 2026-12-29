"use strict";

// Entry point for the page: wires up every button and starts the game.
// Loaded from index.html as <script type="module">, which runs after the page has been parsed.

import * as game from "./controller.js";
import * as tour from "./tour.js";
import { setFlippedBoard, setCoordsShown } from "./board-view.js";
import { setupModals, showModal, hideModal, showChoice } from "./modals.js";
import { setupSettings, resetSettings } from "./settings.js";
import { loadThemes, applyTheme, drawThemePreview } from "./themes.js";
import { dom } from "./dom.js";
import { normalizeCode, HINT_LEVELS } from "../shared/protocol.js";
import { wakeServer, reloadOnServerRestart } from "./server-address.js";
import { codeFromUrl, urlWithoutJoin, networkHost, gameLink, GAME_PARAM } from "./join-link.js";
import { setNetworkHost } from "./multiplayer-view.js";
import { drawLevelChoice, chosenLevel } from "./computer-view.js";
import { setLevelNotesShown } from "./players-view.js";
import { drawHintLevel } from "./render.js";
import { setupAccount } from "./account-view.js";
import { onAccount } from "./account.js";

// Opened from GitHub Pages: start the hosted multiplayer server waking now, so it's ready sooner
wakeServer();
// Opened from start.bat's server: reload when it restarts
reloadOnServerRestart();

function onClick(id, handler) {
	/** @type {HTMLElement} */ (document.getElementById(id)).addEventListener("click", handler);
}

setupModals();

// Settings tab: what each switch does (settings.js). The themes are read from themes/ first.
await loadThemes();
drawThemePreview(dom.settings.themePreview);
const theme = { page: "dark", shade: "dark", board: "brown", pieces: "distinct" }; // as chosen (setupSettings sets each at once)
const setTheme = part => value => {
	theme[part] = value;
	applyTheme(theme);
};
setupSettings({
	// (the demo's bubble moves to its square's new place once the board has turned round)
	blackView: on => setFlippedBoard(on).then(() => tour.refresh()),
	potentialCheck: on => game.setPotentialCheckRule(on),
	hintLevel: level => game.setHintLevel(level),
	// Stepping through the history: circle each piece's types at the end of the game
	showFinal: on => game.setShowFinal(on),
	// The file letters and rank numbers around the board (style.css 7.4)
	showCoords: on => setCoordsShown(on),
	// The prompt by the buttons (status-view.js; style.css 6.1)
	showHelper: on => document.body.classList.toggle("hide-helper", !on),
	// Against the computer: what its level does, under its name (players-view.js; style.css 6.0)
	showLevelNotes: on => setLevelNotesShown(on),
	// ... and the bar by the board (computer-view.js; style.css 7.1)
	showRating: on => document.body.classList.toggle("hide-rating", !on),
	// The page around the board light or dark, the board light or dark, its colour, and how the pieces are drawn (themes.js)
	page: setTheme("page"),
	shade: setTheme("shade"),
	board: setTheme("board"),
	pieces: setTheme("pieces"),
});

// Side panel: hidden until the menu button (☰) opens it.
// style.css shows it when <body> has .panel-open: beside the board on wide screens, over it on tall ones.
function setPanelOpen(open) {
	document.body.classList.toggle("panel-open", open);
	/** @type {HTMLElement} */ (document.getElementById("panelButton")).setAttribute("aria-expanded", String(open));
}
onClick("panelButton", () => setPanelOpen(!document.body.classList.contains("panel-open")));
onClick("panelClose", () => setPanelOpen(false));
// On tall screens the panel is over a dimmed backdrop: tapping the backdrop closes it
/** @type {HTMLElement} */ (document.getElementById("sidePanel")).addEventListener("click", e => {
	if (e.target === e.currentTarget) {setPanelOpen(false);}
});
document.addEventListener("keydown", e => {
	if (e.key == "Escape") {setPanelOpen(false);}
});

// Side buttons
onClick("sideButton1", () => game.sideButton1Click());
onClick("sideButton2", () => game.sideButton2Click());

// Replay stepping
// (during the demo play-through, < and > step through it)
onClick("back2", () => tour.running() || game.stepBackAll());
onClick("back1", () => tour.running() ? tour.back() : game.stepBackMove());
onClick("forward1", () => tour.running() ? tour.next() : game.stepForwardMove());
onClick("forward2", () => tour.running() || game.stepForwardAll());
// A click on a line of the move history shows the position after that ply (history-view.js numbers the lines)
dom.history.addEventListener("click", e => {
	const line = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(".historyLine"));
	if (line) {game.jumpToPly(Number(line.dataset.ply));}
});

// History buttons. Wrapped in arrow functions so the click event isn't passed in as an argument
// (restoreGameHistory, for example, would treat it as the history text).

// Export copies the moves, and says so on the button for a moment. Where the page can't use the clipboard,
// it opens the Edit / Import dialog with the moves selected instead, to copy by hand. Resolves to whether it copied.
const EXPORT_LABEL = dom.exportButton.textContent;
let exportTimer;
async function exportGame() {
	if (await game.exportMoves()) {
		dom.exportButton.textContent = "Copied ✓";
		clearTimeout(exportTimer);
		exportTimer = setTimeout(() => { dom.exportButton.textContent = EXPORT_LABEL; }, 1500);
		return true;
	}
	game.openImport();
	showModal("import");
	dom.importText.select();
	return false;
}
onClick("exportButton", () => exportGame());

// Share copies the address of this game as it now is, at the move being shown: anyone who opens it can step through it. Where the page can't use
// the clipboard, the browser shows the link to copy by hand.
const LINK_LABEL = dom.linkButton.textContent;
let linkTimer;
onClick("linkButton", async () => {
	clearTimeout(linkTimer);
	dom.linkButton.textContent = "Sharing…";
	const move = game.shownMove(); // (now: it can be stepped on from while the game is saved)
	const id = await game.gameId();
	let said = "No server";
	if (id !== null) {
		const link = gameLink(id, location, await knownNetworkHost, move);
		said = await navigator.clipboard?.writeText(link).then(() => "Copied ✓", () => null) ?? LINK_LABEL;
		if (said == LINK_LABEL) { prompt("Copy the link to this game:", link); }
	}
	dom.linkButton.textContent = said;
	linkTimer = setTimeout(() => { dom.linkButton.textContent = LINK_LABEL; }, 1500);
});

// Do what ends this game (`leave`). If its moves haven't been exported, ask first: export, then do it; do it anyway;
// or don't. If the moves can't be copied, the Edit / Import dialog opens to copy them by hand, and it isn't done.
/** @param {() => void} leave @param {{ yes: string, no: string, cancel: string }} buttons */
function offerExport(leave, buttons) {
	if (!game.hasUnexportedMoves()) {
		leave();
		return;
	}
	showChoice({ text: "This game hasn't been exported, so its moves will be lost. Export it first?", ...buttons }, async answer => {
		if (answer === null) { return; }
		if (answer && !(await exportGame())) { return; }
		leave();
	});
}

// Reset starts a new game
onClick("reset", () => {
	tour.stop();
	offerExport(() => game.newGame(), { yes: "Export, then reset", no: "Reset without exporting", cancel: "Keep playing" });
});

// Edit / Import dialog (modals.js opens it; this fills it with the current moves first)
onClick("importButton", () => { tour.stop(); game.openImport(); });
let pasted = ""; // the text last pasted into the box
dom.importText.addEventListener("paste", e => { pasted = e.clipboardData?.getData("text") ?? ""; });
function loadImport() {
	// A move that can't be played keeps the dialog open, saying which, so it can be put right
	const problem = game.importMoves(pasted);
	dom.importError.textContent = problem ?? "";
	if (problem === null) { hideModal("import"); }
}
onClick("importLoad", loadImport);
// Paste & load: the same with whatever is on the clipboard, in place of the moves in the box
onClick("importPaste", async () => {
	let text;
	try {
		text = await navigator.clipboard.readText();
	} catch { // not allowed, or no clipboard (a page opened from another device's http:// address)
		dom.importError.textContent = "Couldn't read the clipboard. Paste the moves into the box instead, then load them.";
		dom.importText.select();
		return;
	}
	if (text.trim() == "") { // (loading nothing would clear the game)
		dom.importError.textContent = "The clipboard has no text to load.";
		return;
	}
	dom.importText.value = pasted = text;
	loadImport();
});
onClick("importCancel", () => hideModal("import"));

// Settings tab: in a multiplayer game, moving the Hint Level slider only says what each level shows, and letting go of
// it asks the opponent, instead of changing the player's own setting (caught before settings.js sees it)
dom.settings.hintLevel.addEventListener("input", e => {
	if (game.isMultiplayer()) {
		e.stopImmediatePropagation();
		drawHintLevel();
	}
}, true);
dom.settings.hintLevel.addEventListener("change", () => {
	if (game.isMultiplayer()) { game.requestHintLevel(HINT_LEVELS[Number(dom.settings.hintLevel.value)]); }
});
onClick("hintWithdraw", () => game.cancelHintLevel());

// Settings tab: every setting back to its default (the page follows the device again)
onClick("settingsReset", () => resetSettings());

// Rules dialog (modals.js opens it from the Info tab)
onClick("rulesClose", () => hideModal("rules"));

// A rated game can be chosen, in the Computer and Multiplayer tabs, while signed in
const rated = els => !els.ratedChoice.hidden && els.rated.checked;
onAccount(({ user }) => { dom.cp.ratedChoice.hidden = dom.mp.ratedChoice.hidden = user === null; });

// Computer tab
onClick("cpPlay", () => {
	tour.stop();
	const value = name => /** @type {HTMLInputElement | null} */ (document.querySelector("input[name=" + name + "]:checked"))?.value;
	const color = value("cpColor") ?? "random";
	if (rated(dom.cp)) {
		game.startMultiplayer({ create: color, rated: true, level: chosenLevel() });
	} else {
		game.startComputer({ color, level: chosenLevel() });
	}
	setPanelOpen(false); // (to the board)
});
dom.cp.slider.addEventListener("input", drawLevelChoice);
drawLevelChoice();
// Stop playing; or, the game over, New game: back to choosing a colour and level
onClick("cpLeave", () => {
	if (game.isComputerOver()) {
		offerExport(() => game.leaveComputer(), { yes: "Export, then new game", no: "New game without exporting", cancel: "Cancel" });
		return;
	}
	showChoice({ text: "Stop playing the computer? This game will be lost, unless you have exported it.", yes: "Stop", no: "Keep playing" },
		stop => {
			if (stop) { game.leaveComputer(); }
		});
});

// Account tab
if (setupAccount()) { setPanelOpen(true); }

// Multiplayer tab
onClick("mpCreate", () => {
	tour.stop();
	const color = /** @type {HTMLInputElement | null} */ (document.querySelector("input[name=mpColor]:checked"))?.value ?? "random";
	game.startMultiplayer({ create: color, rated: rated(dom.mp) });
});
function joinFromInput() {
	const input = dom.mp.codeInput;
	const error = dom.mp.joinError;
	const code = normalizeCode(input.value);
	if (code === null) {
		error.textContent = "Codes look like TIGER-42";
		input.focus();
		return;
	}
	error.textContent = "";
	input.value = "";
	tour.stop();
	game.startMultiplayer({ join: code });
}
onClick("mpJoin", joinFromInput);
dom.mp.codeInput.addEventListener("keydown", e => {
	if (e.key == "Enter") {joinFromInput();}
});
// Copy buttons say "Copied ✓" for a moment
function copyButton(button, text) {
	const label = button.dataset.label ??= button.textContent;
	navigator.clipboard?.writeText(text).then(() => {
		button.textContent = "Copied ✓";
		clearTimeout(button.copiedTimer);
		button.copiedTimer = setTimeout(() => { button.textContent = label; }, 1500);
	}).catch(() => {});
}
onClick("mpCopyCode", () => copyButton(dom.mp.copyCode, dom.mp.code.textContent));
onClick("mpCopyLink", () => copyButton(dom.mp.copyLink, dom.mp.link.href));
// Share… opens the device's own share sheet (messages, email, ...), where it has one: mostly phones
dom.mp.shareLink.hidden = !navigator.share;
onClick("mpShareLink", () => {
	navigator.share({ title: "Play Qhess with me", text: "Join my Qhess game (code " + dom.mp.code.textContent + "):",
		url: dom.mp.link.href }).catch(() => {});
});
// A page opened as localhost makes its join links with this computer's network address instead
const knownNetworkHost = networkHost();
knownNetworkHost.then(setNetworkHost);
onClick("mpLeave", () => {
	const mp = game.ui.multiplayer;
	const over = mp?.rated && mp.result;
	if (over || mp?.bot && mp.phase != "playing") {
		game.leaveMultiplayer();
		return;
	}
	const losing = mp?.rated && mp.opponent != "waiting";
	showChoice({ text: losing ? "Leave this game? It is rated, so once both sides have moved, leaving loses it."
		: "Leave this game? It ends the game for your opponent too.", yes: "Leave game", no: "Stay" },
		leave => {
			if (leave) { game.leaveMultiplayer(); }
		});
});
onClick("mpBack", () => game.backToSinglePlayer());

// Opened from a join link: join that game, straight to the board. The code is taken out of the address, so a
// reload goes back into the game (from its saved seat) rather than trying to join it again.
const joinCode = codeFromUrl();
if (joinCode) {
	history.replaceState(null, "", urlWithoutJoin());
}

// Opened from a saved game's link, to review it: the step buttons are in the panel (on a tall screen it would
// cover the board)
const reviewing = new URL(location.href).searchParams.has(GAME_PARAM);
if (reviewing && !matchMedia("(max-aspect-ratio: 11/10)").matches) { setPanelOpen(true); }

// Make the board's squares and start the first game
game.init(joinCode);

// The demo play-through: from the Info tab, and offered once to a new player (no game of their own yet)
onClick("tourButton", () => { setPanelOpen(false); tour.start(); });
const DEMO_OFFERED_KEY = "qhess.demoOffered";
let demoOffered = true;
try { demoOffered = localStorage.getItem(DEMO_OFFERED_KEY) !== null; localStorage.setItem(DEMO_OFFERED_KEY, "1"); } catch {}
if (!demoOffered && !joinCode && !reviewing && !game.isMultiplayer() && ["", "0b."].includes(game.loadSavedRecord().trim())) {
	showChoice({ text: "New to Qhess? Watch a short demo game: it shows how the pieces work things out as they move.",
		yes: "Watch the demo", no: "Just play" }, watch => { if (watch) { tour.start(); } });
}
