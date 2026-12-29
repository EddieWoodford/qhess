"use strict";

// The Settings tab: one switch (a checkbox in index.html) per setting, but a slider for the hint level, and a button
// to put them all back to default. The theme is four settings, each a switch between two named choices: the page
// (dark or light), the board's shade (dark or light) and colour, and the pieces (themes.js). Until the page or shade is
// chosen it follows the device's own light / dark setting.
//
// To add a setting: add its switch in index.html (see the comment there) and in dom.js settings, add it to
// SETTINGS below, and give main.js setupSettings what to do when it changes.
//
// A remembered setting is kept in this browser (localStorage) and comes back the next time the page is opened.
// The others start at their default every time.

import { dom } from "./dom.js";
import { THEME_CHOICES } from "./themes.js";
import { HINT_LEVELS } from "../shared/protocol.js";

// The device's own light / dark setting
const lightQuery = window.matchMedia?.("(prefers-color-scheme: light)");

// Whether the device asks for light or dark
function deviceShade() {
	return lightQuery?.matches ? "light" : "dark";
}

// name: { default: its value (or a function giving it) when nothing is remembered, remember: whether to keep it
// in this browser, choices: for a setting that isn't just on or off, a function giving the values it can take: a
// slider's positions in order, or the two sides of a switch (off, on) }
const SETTINGS = {
	blackView: { default: false, remember: false }, // multiplayer sets it to your own side, so it isn't kept
	potentialCheck: { default: true, remember: true }, // render.js drawSettings locks it on in a multiplayer game
	showCoords: { default: false, remember: true },
	showHelper: { default: false, remember: true },
	showRating: { default: true, remember: true }, // its switch is in the Computer tab
	showLevelNotes: { default: true, remember: true }, // ... and this one's
	showFinal: { default: false, remember: true }, // its switch is in the History tab, while stepping back
	// How much the board shows before Submit. render.js drawSettings shows a multiplayer game's level instead.
	hintLevel: { default: "captures", remember: true, choices: () => HINT_LEVELS },
	// The theme (themes.js)
	page: { default: deviceShade, remember: true, choices: () => THEME_CHOICES.page },
	shade: { default: deviceShade, remember: true, choices: () => THEME_CHOICES.shade },
	board: { default: "brown", remember: true, choices: () => THEME_CHOICES.board },
	pieces: { default: "distinct", remember: true, choices: () => THEME_CHOICES.pieces },
};

const STORAGE_KEY = "qhess.settings";

// What to do when each setting changes (from setupSettings)
let applyFns = {};

// The value of each setting with choices, as last set (its slider may be showing a multiplayer game's instead)
const chosen = {};

function defaultValue(setting) {
	return typeof setting.default == "function" ? setting.default() : setting.default;
}

// The choices nearest to one of the four themes there were before 2026-12-27 ("dark-simple", ...)
function fromOldTheme(theme) {
	const [, page, pieces] = /^(dark|light)-(simple|distinct)$/.exec(theme) ?? [];
	return page ? { page, pieces, board: theme == "dark-simple" ? "grey" : "brown" } : {};
}

// The remembered settings, as { name: value }. Empty if there are none, or the browser won't keep them.
// A page without a shade is from when one choice was both (choosing a page now remembers the shade too: change).
function loadRemembered() {
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") ?? {};
		const settings = { ...fromOldTheme(saved.theme), ...saved };
		return settings.page ? { shade: settings.page, ...settings } : settings;
	} catch {
		return {};
	}
}

function remember(name, value) {
	try {
		const saved = loadRemembered();
		saved[name] = value;
		localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
	} catch {
		// The browser won't keep it (e.g. storage is blocked): it lasts until the page is closed
	}
}

// Whether a value could be this setting's (a remembered one might be from an older version of the page)
function isValid(setting, value) {
	return setting.choices ? setting.choices().includes(value) : typeof value == "boolean";
}

function isRemembered(name) {
	return isValid(SETTINGS[name], loadRemembered()[name]);
}

// A setting's value as shown: its switch, or its choice
function shown(name) {
	return SETTINGS[name].choices ? chosen[name] : dom.settings[name].checked;
}

// Show a setting's value on its switch (or slider) and apply it
function set(name, value) {
	if (SETTINGS[name].choices) {
		chosen[name] = value;
		const position = SETTINGS[name].choices().indexOf(value);
		if (dom.settings[name].type == "range") {
			dom.settings[name].value = String(position);
		} else {
			dom.settings[name].checked = position == 1;
		}
	} else {
		dom.settings[name].checked = value;
	}
	applyFns[name](value);
}

// Settings held at a value for now, whatever the player chose: { name: the player's own value }
const held = {};

// Hold a switch at a value: it shows that value and can't be changed (the demo holds Show coordinates on, as its
// thought bubbles name squares). With no value, let it go: the player's own value comes back.
function holdSetting(name, value) {
	const input = dom.settings[name];
	if (value !== undefined) {
		if (!(name in held)) { held[name] = shown(name); }
		input.disabled = true;
		set(name, value);
	} else if (name in held) {
		input.disabled = false;
		set(name, held[name]);
		delete held[name];
	}
}

// The player changed a setting
function change(name, value) {
	if (SETTINGS[name].remember) {
		if (name == "page") { remember("shade", shown("shade")); } // (see loadRemembered)
		remember(name, value);
	}
	set(name, value);
}

// Set every switch to its remembered (or default) value and apply it, then apply each change the player makes.
// apply: { name: function(value) } for every setting, called with true / false (or a choice's value).
function setupSettings(apply) {
	applyFns = apply;
	const saved = loadRemembered();
	for (const [name, setting] of Object.entries(SETTINGS)) {
		const input = dom.settings[name];
		set(name, setting.remember && isValid(setting, saved[name]) ? saved[name] : defaultValue(setting));
		input.addEventListener("input", () => {
			const position = input.type == "range" ? Number(input.value) : Number(input.checked);
			change(name, setting.choices ? setting.choices()[position] : input.checked);
		});
	}
	// Until they are chosen, the page and the board's shade follow the device, even when it changes while the page is open
	lightQuery?.addEventListener?.("change", () => {
		for (const name of ["page", "shade"]) {
			if (!isRemembered(name)) { set(name, deviceShade()); }
		}
	});
}

// Every setting back to its default, and nothing remembered, so the page and board follow the device again.
// A setting that can't be changed just now (Black's view in a multiplayer game) is left as it is.
function resetSettings() {
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Nothing could be remembered anyway
	}
	for (const [name, setting] of Object.entries(SETTINGS)) {
		const input = dom.settings[name];
		const value = defaultValue(setting);
		if (name in held) { held[name] = value; continue; } // (it comes back when let go)
		if (!setting.remember && input.disabled) { continue; }
		// Only the ones that change (Potential Check, say, restarts a game at move 0 when it is applied). A locked
		// switch shows the game's value rather than the player's, so it is applied anyway.
		if (shown(name) === value && !input.disabled) { continue; }
		set(name, value);
	}
}

export { setupSettings, resetSettings, holdSetting };
