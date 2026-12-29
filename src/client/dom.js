"use strict";

// Every fixed element of the page that the code uses, looked up once. (The board's squares are made by
// board-view.js buildBoard, which keeps its own references to them.)
// Modules load after the page has been parsed, so the elements exist when this runs.

// (the page always has these elements)
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

const dom = {
	board: $("board"),

	// The two players, by the board (players-view.js)
	players: { w: $("playerW"), b: $("playerB") },
	playArea: $("playArea"), // what holds them, the board and the controls
	controls: $("controls"),

	// Status bar, by the board
	prompt: $("prompt"),
	statusButtons: $("statusButtons"), // the row of the two
	sideButton1: /** @type {HTMLButtonElement} */ ($("sideButton1")),
	sideButton2: /** @type {HTMLButtonElement} */ ($("sideButton2")),

	// The banner over the board when the game ends
	gameOver: $("gameOver"),
	gameOverTitle: $("gameOverTitle"),
	gameOverDetail: $("gameOverDetail"),

	// History tab
	history: $("movehistory"),
	historyBox: $("historyBox"), // what scrolls: the record, and the chart beside it
	strengthChart: $("strengthChart"),
	strengthArea: $("strengthArea"),
	strengthLine: $("strengthLine"),
	stepButtons: { back2: $("back2"), back1: $("back1"), forward1: $("forward1"), forward2: $("forward2") },
	historyButtons: /** @type {HTMLElement[]} */ ([...document.querySelectorAll("#gameMetaTab .historyButton")]),
	// the history buttons that would change the game: hidden in a multiplayer game
	localOnlyButtons: ["reset", "importButton"].map($),
	finalSwitch: $("finalSwitch"), // in the place of the others beside Share, while stepping through the history
	exportButton: $("exportButton"),
	linkButton: /** @type {HTMLButtonElement} */ ($("linkButton")),
	importText: /** @type {HTMLTextAreaElement} */ ($("importText")), // the Edit / Import dialog's text box
	importError: $("importError"), // ... and why its moves couldn't be loaded

	// History tab: the captured pieces
	whiteCaptured: $("whitecaptured"),
	blackCaptured: $("blackcaptured"),

	// Computer tab (computer-view.js)
	cp: {
		start: $("cpStart"),
		game: $("cpGame"),
		color: $("cpColor"),
		level: $("cpLevel"),
		slider: /** @type {HTMLInputElement} */ ($("cpLevelSlider")),
		levelName: $("cpLevelName"),
		levelNotes: $("cpLevelNotes"),
		status: $("cpStatus"),
		play: /** @type {HTMLButtonElement} */ ($("cpPlay")),
		ratedChoice: $("cpRatedChoice"),
		rated: /** @type {HTMLInputElement} */ ($("cpRated")),
		ratedNote: $("cpRatedNote"),
		leave: $("cpLeave"),
		tabTitle: $("cpTabTitle"),
		bar: $("cpBar"),       // beside the board: who is ahead
	},

	// Multiplayer tab (multiplayer-view.js), and the line above the prompt in a multiplayer game
	mpBadge: $("mpBadge"),
	turnTime: $("turnTime"),
	mp: {
		start: $("mpStart"),
		game: $("mpGame"),
		ended: $("mpEnded"),
		code: $("mpCode"),
		invite: $("mpInvite"),
		link: /** @type {HTMLAnchorElement} */ ($("mpLink")),
		qr: $("mpQr"),
		copyCode: $("mpCopyCode"),
		copyLink: $("mpCopyLink"),
		shareLink: $("mpShareLink"),
		codeInput: /** @type {HTMLInputElement} */ ($("mpCodeInput")),
		joinError: $("mpJoinError"),
		message: $("mpMessage"),
		color: $("mpColor"),
		codeLabel: $("mpCodeLabel"),
		ratedChoice: $("mpRatedChoice"),
		rated: /** @type {HTMLInputElement} */ ($("mpRated")),
		ratedNote: $("mpRatedNote"),
		time: $("mpTime"),
		leave: $("mpLeave"),
		opponent: $("mpOpponent"),
		connection: $("mpConnection"),
		endedText: $("mpEndedText"),
		tabTitle: $("mpTabTitle"),
	},

	// Account tab (account-view.js)
	account: {
		tab: /** @type {HTMLInputElement} */ ($("tabAccount")),
		tabTitle: $("acTabTitle"),
		out: $("acOut"),
		in: $("acIn"),
		signInButtons: $("acSignInButtons"), // (each with its data-service)
		linkButtons: $("acLinkButtons"),
		email: $("acEmail"),
		emailForm: $("acEmailForm"),
		emailInput: /** @type {HTMLInputElement} */ ($("acEmailInput")),
		codeForm: $("acCodeForm"),
		codeInput: /** @type {HTMLInputElement} */ ($("acCodeInput")),
		codeButton: $("acCodeButton"),
		emailNote: $("acEmailNote"),
		devForm: $("acDevForm"),
		devInput: /** @type {HTMLInputElement} */ ($("acDevInput")),
		name: $("acName"),
		nameRow: $("acNameRow"),
		editName: $("acEditName"),
		nameForm: $("acNameForm"),
		nameInput: /** @type {HTMLInputElement} */ ($("acNameInput")),
		cancelName: $("acCancelName"),
		rating: $("acRating"),
		ratedGames: $("acRatedGames"),
		services: $("acServices"),
		signOut: $("acSignOut"),
		delete: $("acDelete"),
		message: $("acMessage"),
	},

	// Settings tab: one switch (checkbox) per setting
	settings: {
		blackView: /** @type {HTMLInputElement} */ ($("settingBlackView")),
		potentialCheck: /** @type {HTMLInputElement} */ ($("settingPotentialCheck")),
		showFinal: $("settingShowFinal"), // (in the History tab)
		showCoords: $("settingShowCoords"),
		showRating: $("settingShowRating"), // (in the Computer tab)
		showLevelNotes: $("settingShowLevelNotes"), // (there too)
		showHelper: $("settingShowHelper"),
		hintLevel: /** @type {HTMLInputElement} */ ($("settingHintLevel")), // a slider (positions: protocol.js HINT_LEVELS)
		hintLevelName: $("hintLevelName"), // ... and under it, the level it is at and what that shows
		hintLevelNote: $("hintLevelNote"),
		hintRequest: $("hintRequest"),    // ... and an open request to change a multiplayer game's level
		hintRequestText: $("hintRequestText"),
		hintWithdraw: $("hintWithdraw"),
		page: $("settingPage"),     // the theme's switches (off / on: the two of themes.js THEME_CHOICES)
		shade: $("settingShade"),   // (the board's)
		board: $("settingBoard"),
		pieces: $("settingPieces"),
		themePreview: $("themePreview"), // ... and under them, example squares (themes.js drawThemePreview)
	},

	debug: $("debug"),
};

// Show or hide an element while keeping its place in the layout (so the things around it don't move)
function setVisible(el, visible) {
	el.classList.toggle("invisible", !visible);
}

export { dom, setVisible };
