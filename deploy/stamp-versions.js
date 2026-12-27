// Stamps a copy of the site for GitHub Pages so that a browser never runs an old cached script with a new page.
// Run by .github/workflows/pages.yml on the copy it deploys, not on the repo:
//
//   node deploy/stamp-versions.js _site
//
// Pages lets browsers keep every file for 10 minutes, each on its own clock, so just after a deploy a new
// index.html could run with an old cached script. So the scripts get addresses carrying a version (Pages ignores
// the ?v=… part and serves the file as usual): the page's module script, every relative import in every script
// under src/, and the computer opponent's worker (`new URL("…/worker.js", import.meta.url)`). It is one version for
// all the scripts, a hash of them all: a deploy that changes any script gives every script a new address. (One per
// script can't work: a script's address would have to include its imports' versions, and the scripts import each
// other in a circle. An import map would, but Web Workers don't use the page's.) The stylesheets
// (style.css and arrows.css) share one of their own.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The first 10 hex digits of the SHA-256 of these contents
function hashOf(...contents) {
	const hash = createHash("sha256");
	for (const content of contents) { hash.update(content); }
	return hash.digest("hex").slice(0, 10);
}

// Every .js file under dir, as paths relative to root with forward slashes, sorted
function scriptsUnder(root, dir) {
	return readdirSync(path.join(root, dir)).sort().flatMap(name => {
		const rel = dir + "/" + name;
		if (statSync(path.join(root, rel)).isDirectory()) { return scriptsUnder(root, rel); }
		return name.endsWith(".js") ? [rel] : [];
	});
}

// A script with `?v=version` on each relative import (`from "./x.js"`, `import "./x.js"`) and each
// `new URL("./x.js", import.meta.url)`
function stampScript(source, version) {
	return source
		.replace(/(\bfrom\s*|\bimport\s*)(["'])(\.\.?\/[^"'?]+\.js)\2/g, (_all, start, quote, rel) =>
			start + quote + rel + "?v=" + version + quote)
		.replace(/(new URL\(\s*)(["'])(\.\.?\/[^"'?]+\.js)\2(\s*,\s*import\.meta\.url)/g, (_all, start, quote, rel, end) =>
			start + quote + rel + "?v=" + version + quote + end);
}

// A page (index.html, or games/index.html, one folder down) with the versions in it: { scripts, style } stamped on
// its module scripts under src/ and on the links to style.css and arrows.css
function stampIndex(html, { scripts, style }) {
	if (!/<script type="module" src="(\.\.\/)?src\//.test(html)) { throw new Error("the page has no module script to stamp"); }
	return html
		.replace(/(<script type="module" src=")((?:\.\.\/)?src\/[^"?]+\.js)"/g, (_all, start, rel) => start + rel + "?v=" + scripts + '"')
		.replace(/(<link rel="stylesheet" href=")((?:\.\.\/)?(?:style|arrows)\.css)"/g, (_all, start, rel) => start + rel + "?v=" + style + '"');
}

// Stamp the site in dir: every script under src/ and the two pages. Returns { scripts, style }: the versions.
function stampSite(dir) {
	const scripts = scriptsUnder(dir, "src");
	const sources = Object.fromEntries(scripts.map(rel => [rel, readFileSync(path.join(dir, rel), "utf8")]));
	const versions = {
		scripts: hashOf(...scripts.flatMap(rel => [rel, "\0", sources[rel], "\0"])),
		style: hashOf(...["style.css", "arrows.css"].map(rel => readFileSync(path.join(dir, rel)))),
	};
	for (const rel of scripts) {
		writeFileSync(path.join(dir, rel), stampScript(sources[rel], versions.scripts));
	}
	for (const page of ["index.html", "games/index.html"].map(rel => path.join(dir, rel))) {
		writeFileSync(page, stampIndex(readFileSync(page, "utf8"), versions));
	}
	return versions;
}

if (process.argv[1] && path.resolve(process.argv[1]) == fileURLToPath(import.meta.url)) {
	const dir = process.argv[2];
	if (!dir) {
		console.error("Usage: node deploy/stamp-versions.js <site folder>");
		process.exit(1);
	}
	const versions = stampSite(dir);
	console.log("Stamped the scripts (version " + versions.scripts + ") and stylesheets (" + versions.style + ") in " + dir);
}

export { stampScript, stampIndex, stampSite };
