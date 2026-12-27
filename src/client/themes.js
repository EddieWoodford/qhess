"use strict";

// The board themes: one CSS file in themes/ for each combination of the Settings tab's three choices, named
// {page}-{board}-{pieces}.css. A theme sets the board's colours and how the pieces are drawn (style.css 1.1 lists
// what it sets); the page choice also makes the page around the board light or dark (style.css 1).
//
// To change a theme: make one with tools/theme-generator.html (Export) and save it over the file, or edit the file.

import { waveHTML } from "./glyphs.js";

// The values of each choice
const THEME_CHOICES = {
	page: ["dark", "light"],     // the page, and whether the board's colours are dark or light
	board: ["grey", "brown"],
	pieces: ["simple", "distinct"], // one colour per side, or one per type on a box per side
};

const themeId = (page, board, pieces) => page + "-" + board + "-" + pieces;

const THEME_IDS = THEME_CHOICES.page.flatMap(page => THEME_CHOICES.board.flatMap(board =>
	THEME_CHOICES.pieces.map(pieces => themeId(page, board, pieces))));

// Read every theme file and add its CSS to the page, each under [data-board-theme="{id}"] in place of the file's
// .qhess-theme, so the page shows whichever theme its attribute names.
async function loadThemes() {
	const loaded = await Promise.all(THEME_IDS.map(async id => {
		try {
			const res = await fetch("themes/" + id + ".css", { cache: "no-store" });
			return res.ok ? (await res.text()).replaceAll(".qhess-theme", '[data-board-theme="' + id + '"]') : "";
		} catch {
			return ""; // a theme that can't be read is left out
		}
	}));
	const style = document.createElement("style");
	style.id = "themeStyles";
	style.textContent = loaded.join("\n");
	document.head.append(style);
}

// Show the theme for these choices
function applyTheme({ page, board, pieces }) {
	document.documentElement.dataset.theme = page;
	document.documentElement.dataset.boardTheme = themeId(page, board, pieces);
}

// The Settings tab's example of the theme shown: a light square with a White bishop, a dark one with a Black piece
// that could still be anything, and each side's other kind
function drawThemePreview(container) {
	container.innerHTML = [["white", "B", "w"], ["black", "KQRBNP", "b"], ["white", "KQRBNP", "w"], ["black", "N", "b"]]
		.map(([square, waves, color]) => '<div class="boardsquare ' + square + 'square theme-square">' + waveHTML(waves, color) + '</div>')
		.join("");
}

export { THEME_CHOICES, THEME_IDS, loadThemes, applyTheme, drawThemePreview };
