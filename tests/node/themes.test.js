// The board themes in themes/: one file for every combination of the Settings tab's choices, each setting everything
// a theme needs (style.css 1.1), with colours that can be told apart.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { THEME_IDS } from "../../src/client/themes.js";

const dir = fileURLToPath(new URL("../../themes/", import.meta.url));
const files = readdirSync(dir).filter(f => f.endsWith(".css")).sort();

test("there is a theme file for each shade, board and pieces, and no other", () => {
	assert.deepEqual(files, THEME_IDS.map(id => id + ".css").sort());
});

const REQUIRED = [
	"--theme-name", "--theme-shade",
	"--board-white-col", "--board-black-col", "--board-square-border", "--board-edge-col",
	"--board-text-col", "--board-ground-col",
	..."KQRBNP".split("").map(t => "--white-" + t),
	"--glyph-w-bg", "--glyph-b-bg", "--glyph-radius", "--glyph-padding", "--glyph-margin", "--glyph-shadow",
	"--glyph-line-height", "--uncollapsed-size", "--collapsed-size",
	...["w", "b"].flatMap(s => "KQRBNP".split("").map(t => "--piece-" + s + t)),
	"--piece-selectedStart-col", "--piece-dest-col", "--piece-capture-col", "--piece-checkKing-col",
	"--piece-checkAttacker-col",
];

// WCAG contrast of two #rrggbb colours
function luminance(hex) {
	const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
		.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
	const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
	return (high + 0.05) / (low + 0.05);
}

for (const file of files) {
	test("theme " + file + " sets every theme variable, under .qhess-theme", () => {
		const css = readFileSync(dir + file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
		assert.match(css, /\.qhess-theme\s*\{/);
		const set = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
		assert.deepEqual(REQUIRED.filter(v => !set.has(v)), []);
		assert.match(css, new RegExp("--theme-shade:\\s*" + file.split("-")[0] + "\\s*;"));
	});

	test("theme " + file + ": the pieces stand out from what is behind them", () => {
		const css = readFileSync(dir + file, "utf8");
		const colour = name => css.match(new RegExp(name + ":\\s*(#[0-9a-f]{6})"))?.[1] ?? "";
		const simple = file.endsWith("-simple.css");
		for (const side of "wb") {
			const behind = simple ? ["--board-white-col", "--board-black-col"] : ["--glyph-" + side + "-bg"];
			for (const type of "KQRBNP") {
				for (const back of behind) {
					const ratio = contrast(colour("--piece-" + side + type), colour(back));
					assert.ok(ratio >= (simple ? 3 : 4.5), side + type + " on " + back + " is " + ratio.toFixed(2) + ":1");
				}
			}
		}
	});

	// Whatever the page is like: all of this is on colours of the theme's own
	test("theme " + file + ": the highlights, captured pieces and text over the board can be read", () => {
		const css = readFileSync(dir + file, "utf8");
		const colour = name => css.match(new RegExp(name + ":\\s*(#[0-9a-f]{6})"))?.[1] ?? "";
		const atLeast = (least, name, back, what) => {
			const ratio = contrast(colour(name), back);
			assert.ok(ratio >= least, name + " on " + what + " is " + ratio.toFixed(2) + ":1");
		};
		const [ground, edge] = [colour("--board-ground-col"), colour("--board-edge-col")];
		atLeast(4.5, "--board-text-col", edge, "the coordinate strip");
		atLeast(4.5, "--board-text-col", ground, "the demo's bubble");
		for (const side of "wb") {
			atLeast(3, "--piece-" + side + "K", ground, "the demo's bubble"); // (the speaker's name)
			if (file.endsWith("-distinct.css")) { continue; } // (its pieces are on their boxes)
			atLeast(3, "--piece-" + side + "K", edge, "the captured pieces' strip");
			for (const fill of ["selectedStart", "checkKing", "checkAttacker"]) { // style.css 7.2: 35% of it
				const [f, g] = [colour("--piece-" + fill + "-col"), ground];
				const mixed = "#" + [1, 3, 5].map(i => Math.round(parseInt(f.slice(i, i + 2), 16) * 0.35 + parseInt(g.slice(i, i + 2), 16) * 0.65)
					.toString(16).padStart(2, "0")).join("");
				atLeast(3, "--piece-" + side + "K", mixed, "the " + fill + " fill");
			}
		}
	});
}
