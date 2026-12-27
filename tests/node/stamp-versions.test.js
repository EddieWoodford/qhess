// deploy/stamp-versions.js: the GitHub Pages copy of the site sends every script (the page's, each import, and
// the computer opponent's worker) and the stylesheet to an address carrying a version, so a browser never runs an
// old cached script with a new page.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, cpSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stampScript, stampIndex, stampSite } from "../../deploy/stamp-versions.js";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("stamps the page's module script and stylesheet", () => {
	const html = '<head>\n    <link rel="stylesheet" href="style.css">\n    <link rel="stylesheet" href="arrows.css">\n    <script>/* plain */</script>\n'
		+ '    <script type="module" src="src/client/main.js"></script>\n</head>';
	const out = stampIndex(html, { scripts: "aaa", style: "ccc" });
	assert.match(out, /href="style\.css\?v=ccc"/);
	assert.match(out, /href="arrows\.css\?v=ccc"/);
	assert.match(out, /src="src\/client\/main\.js\?v=aaa"/);
	assert.match(out, /<script>\/\* plain \*\/<\/script>/);
	assert.doesNotMatch(out, /importmap/);
});

test("refuses a page it can't stamp", () => {
	assert.throws(() => stampIndex("<head></head>", { scripts: "a", style: "b" }), /no module script/);
});

test("stamps a script's relative imports and worker address, and nothing else", () => {
	const source = [
		'import { a } from "./a.js";',
		"import { b } from '../b/b.js';",
		'export { c } from "./c.js";',
		'import "./side-effect.js";',
		'import fs from "node:fs";',
		'/** @typedef {import("./state.js").GameState} GameState */',
		'new Worker(new URL("../engine/ai/worker.js", import.meta.url), { type: "module" });',
		'new URL("network-address", loc.href);',
	].join("\n");
	assert.equal(stampScript(source, "v1"), [
		'import { a } from "./a.js?v=v1";',
		"import { b } from '../b/b.js?v=v1';",
		'export { c } from "./c.js?v=v1";',
		'import "./side-effect.js?v=v1";',
		'import fs from "node:fs";',
		'/** @typedef {import("./state.js").GameState} GameState */',
		'new Worker(new URL("../engine/ai/worker.js?v=v1", import.meta.url), { type: "module" });',
		'new URL("network-address", loc.href);',
	].join("\n"));
});

test("stamps a copy of the real site: every relative import of every script, one version that changes with any", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "qhess-stamp-"));
	try {
		cpSync(path.join(root, "src"), path.join(dir, "src"), { recursive: true });
		for (const f of ["index.html", "style.css", "arrows.css", "games"]) { cpSync(path.join(root, f), path.join(dir, f), { recursive: true }); }
		const versions = stampSite(dir);
		assert.match(versions.scripts, /^[0-9a-f]{10}$/);
		const html = readFileSync(path.join(dir, "index.html"), "utf8");
		assert.match(html, new RegExp('src="src/client/main\\.js\\?v=' + versions.scripts + '"'));
		assert.match(html, new RegExp('href="style\\.css\\?v=' + versions.style + '"'));
		const gamesPage = readFileSync(path.join(dir, "games/index.html"), "utf8");
		assert.match(gamesPage, new RegExp('src="\\.\\./src/client/games-page\\.js\\?v=' + versions.scripts + '"'));
		assert.match(gamesPage, new RegExp('href="\\.\\./style\\.css\\?v=' + versions.style + '"'));
		const scripts = readdirSync(path.join(dir, "src"), { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".js"));
		let imports = 0;
		for (const f of scripts) {
			const source = readFileSync(path.join(dir, "src", f), "utf8");
			// Every relative import (and the worker's address) carries the version
			for (const [, rel] of source.matchAll(/(?:\bfrom\s*|\bimport\s*|new URL\(\s*)["'](\.\.?\/[^"']+)["']/g)) {
				assert.ok(rel.endsWith(".js?v=" + versions.scripts), f + ": " + rel);
				imports++;
			}
		}
		assert.ok(imports > 50, "found the imports");
		assert.match(readFileSync(path.join(dir, "src/client/computer-session.js"), "utf8"),
			new RegExp('worker\\.js\\?v=' + versions.scripts));

		// Change one script and stamp a fresh copy again: the version changes
		const again = mkdtempSync(path.join(tmpdir(), "qhess-stamp-"));
		try {
			cpSync(path.join(root, "src"), path.join(again, "src"), { recursive: true });
			for (const f of ["index.html", "style.css", "arrows.css", "games"]) { cpSync(path.join(root, f), path.join(again, f), { recursive: true }); }
			writeFileSync(path.join(again, "src/client/glyphs.js"), "// changed\n", { flag: "a" });
			const changed = stampSite(again);
			assert.notEqual(changed.scripts, versions.scripts);
			assert.equal(changed.style, versions.style);
		} finally {
			rmSync(again, { recursive: true, force: true });
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
