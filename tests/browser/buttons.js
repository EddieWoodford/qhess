// Every button's text stays inside it (run.js), on screens from a small phone to a desktop: with the text it has, and with a long
// one, as many are given theirs by the page's code. Throws, naming the buttons whose text doesn't fit.

import assert from "node:assert/strict";
import { startServer } from "../../server/server.js";

const SCREENS = [
	{ width: 320, height: 568, touch: true },
	{ width: 390, height: 844, touch: true },
	{ width: 820, height: 1180, touch: true },
	{ width: 844, height: 390, touch: true },
	{ width: 1200, height: 800, touch: false },
];
const LONG_TEXT = "Stop playing without exporting this game";

/** @param {import("playwright").Browser} browser */
async function checkButtons(browser) {
	const server = await startServer({ port: 0, accounts: { secret: "for the browser tests, 32 characters", dev: true } });
	try {
		const problems = await Promise.all(SCREENS.map(async ({ width, height, touch }) => {
			const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
			const page = await context.newPage();
			await page.addInitScript(() => localStorage.setItem("qhess.demoOffered", "1"));
			await page.goto("http://localhost:" + server.port + "/");
			await page.waitForSelector("#acTabTitle:not([hidden])", { state: "attached" }); // (the page has started)
			const found = await page.evaluate(overflowing, LONG_TEXT);
			await context.close();
			return found.map(problem => width + "x" + height + ": " + problem);
		}));
		assert.deepEqual(problems.flat(), [], "buttons whose text doesn't fit");
	} finally {
		await server.close();
	}
}

// In the page: show everything it can show, a tab at a time, and measure each button. Returns what is wrong.
/** @param {string} longText */
function overflowing(longText) {
	document.body.classList.add("panel-open");
	for (const el of document.querySelectorAll("body [hidden]")) { el.removeAttribute("hidden"); }
	for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".modalWrapper"))) { el.style.display = "block"; }
	const buttons = [...document.querySelectorAll("button")].filter(b => !b.closest("#board")); // (the squares hold pieces, not text)
	/** @type {Set<Element>} */
	const measured = new Set();
	/** @type {Set<string>} */
	const problems = new Set();
	const measure = (/** @type {HTMLButtonElement} */ button) => {
		const box = button.getBoundingClientRect();
		if (box.width == 0) { return; } // (in another tab)
		measured.add(button);
		const range = document.createRange();
		range.selectNodeContents(button);
		if (button.textContent?.trim() == "") { return; } // (given its text later: the long one stands for it)
		const text = range.getBoundingClientRect();
		if (text.left < box.left - 0.5 || text.right > box.right + 0.5 || text.top < box.top - 0.5 || text.bottom > box.bottom + 0.5) {
			problems.add("\"" + button.textContent?.trim() + "\"" + (button.id ? " (" + button.id + ")" : "") + " " + Math.round(text.width) + "x" + Math.round(text.height)
				+ " in " + Math.round(box.width) + "x" + Math.round(box.height));
		}
	};
	const everyTab = () => {
		for (const tab of /** @type {NodeListOf<HTMLInputElement>} */ (document.querySelectorAll("input[name=" + tabs + "]"))) {
			tab.checked = true;
			buttons.forEach(measure);
		}
	};
	const tabs = /** @type {HTMLInputElement} */ (document.getElementById("tabAccount")).name;
	everyTab();
	for (const button of buttons) {
		if (button.matches(".historyButton, .sidebutton")) { button.textContent = longText; } // (the others have a symbol)
	}
	everyTab();
	for (const button of buttons) {
		if (!measured.has(button)) { problems.add("never shown, so not checked: " + (button.id || button.outerHTML)); }
	}
	return [...problems];
}

export { checkButtons };
