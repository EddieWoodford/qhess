// Signing in and rated games, in real pages (run.js): two players, each in a browser of their own, using the page's own
// buttons except to make their moves. Throws if anything is wrong. shots: a folder for screenshots, or null.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { startServer } from "../../server/server.js";
import { LEVEL_INFO } from "../../src/client/level-info.js";

/** @typedef {import("playwright").Page} Page */

/** @param {import("playwright").Browser} browser @param {string | null} [shots] */
async function checkAccounts(browser, shots = null) {
	let emailed = "";
	const server = await startServer({ port: 0, accounts: { secret: "for the browser tests, 32 characters", dev: true,
		sendEmail: async ({ text }) => { emailed = /** @type {RegExpExecArray} */ (/\d{6}/.exec(text))[0]; } } });
	const home = "http://localhost:" + server.port + "/";
	/** @type {string[]} */
	const errors = [];
	if (shots) { mkdirSync(shots, { recursive: true }); }
	const shot = async (/** @type {Page} */ page, /** @type {string} */ name) => { if (shots) { await page.screenshot({ path: path.join(shots, name + ".png") }); } };
	// (a click before the page's script has started would be lost)
	const open = async (/** @type {Page} */ page) => {
		await page.goto(home);
		await page.waitForSelector("#acTabTitle:not([hidden])", { state: "attached" });
	};
	/** @param {string} as @param {{ width: number, height: number }} viewport */
	const signIn = async (as, viewport) => {
		const page = await (await browser.newContext({ viewport })).newPage();
		page.setDefaultTimeout(15000);
		page.on("pageerror", err => errors.push(err.message));
		await page.addInitScript(() => localStorage.setItem("qhess.demoOffered", "1"));
		await open(page);
		await page.click("#panelButton");
		await page.click("#acTabTitle");
		await page.fill("#acDevInput", as);
		await page.press("#acDevInput", "Enter");
		await page.waitForSelector("#acIn:not([hidden])");
		return page;
	};
	// Play a turn, written as in a history file, or surrender
	const play = (/** @type {Page} */ page, /** @type {string} */ text) => page.evaluate(async ply => {
		const game = await import(/** @type {any} */ ("/src/client/controller.js"));
		if (!game.doMoveFromText(ply)) { throw new Error("Couldn't play " + ply + " (" + game.ui.state + "): " + document.getElementById("debug")?.textContent); }
	}, text);
	// Wait until the page is at this step of a turn (controller.js ui.state)
	const step = async (/** @type {Page} */ page, /** @type {string} */ wanted) => {
		let state;
		for (let i = 0; i < 600 && state != wanted; i++) {
			if (i > 0) { await page.waitForTimeout(25); }
			state = await page.evaluate(async () => (await import(/** @type {any} */ ("/src/client/controller.js"))).ui.state);
		}
		assert.equal(state, wanted);
	};
	const text = (/** @type {Page} */ page, /** @type {string} */ id) => page.locator(id).innerText();
	try {
		const a = await signIn("anna", { width: 1200, height: 800 }), b = await signIn("ben", { width: 390, height: 844 });

		// Another way to sign in: by email, with a code
		await a.fill("#acEmailInput", "anna@example.com");
		await a.press("#acEmailInput", "Enter");
		await a.waitForSelector("#acCodeForm:not([hidden])");
		await shot(a, "email-code");
		await a.fill("#acCodeInput", emailed);
		await a.press("#acCodeInput", "Enter");
		await a.waitForFunction(() => document.getElementById("acServices")?.textContent == "Pretend sign-in, Email");
		await a.waitForSelector("#acEmail", { state: "hidden" });
		await a.click("#acSignOut");
		await a.waitForSelector("#acOut:not([hidden])");
		await shot(a, "signed-out");
		await a.fill("#acEmailInput", "anna@example.com");
		await a.press("#acEmailInput", "Enter");
		await a.waitForSelector("#acCodeForm:not([hidden])");
		await a.fill("#acCodeInput", emailed);
		await a.press("#acCodeInput", "Enter");
		await a.waitForSelector("#acIn:not([hidden])");

		// A name of one's own
		await a.click("#acEditName");
		await a.fill("#acNameInput", "Quiet Queen");
		await a.press("#acNameInput", "Enter");
		await a.waitForFunction(() => document.getElementById("acName")?.textContent == "Quiet Queen");
		await b.click("#acEditName");
		await b.fill("#acNameInput", "quiet queen");
		await b.press("#acNameInput", "Enter");
		await b.waitForFunction(() => document.getElementById("acMessage")?.textContent == "Someone else has that name");
		await b.click("#acCancelName");
		await shot(b, "account-phone");

		// A rated game between them
		await a.click("#mpTabTitle");
		await a.check("input[name=mpColor][value=w]");
		await a.check("#mpRated");
		await shot(a, "rated-choice");
		await a.click("#mpCreate");
		await a.waitForFunction(() => /^[A-Z]+-\d\d$/.test(document.getElementById("mpCode")?.textContent ?? ""));
		await b.click("#mpTabTitle");
		await b.fill("#mpCodeInput", await text(a, "#mpCode"));
		await b.click("#mpJoin");
		await step(b, "move0");
		assert.match(await text(b, "#mpBadge"), /^Rated · you are Black/);
		assert.equal(await text(b, "#playerW"), "Quiet Queen · rated 1000");
		await play(b, "0b.");
		await step(a, "clear");
		await play(a, "1w. e2e4");
		await step(b, "clear");
		await play(b, "1b. d7d5");
		await step(a, "clear");
		await shot(a, "rated-game");
		await b.click("#panelClose");
		await shot(b, "rated-game-phone");
		await play(a, "2w. resigns");
		await b.waitForSelector("#gameOver:not([hidden])");
		await b.waitForFunction(() => document.getElementById("gameOverDetail")?.textContent == "Black wins. Your rating: 1000 → 1020");
		await shot(b, "rated-over-phone");
		await a.waitForFunction(() => document.getElementById("acRating")?.textContent == "980");
		await a.click("#gameOver"); // (put the banner away)
		await a.click("#mpLeave"); // (over: it doesn't ask)
		await a.waitForSelector("#mpStart:not([hidden])");

		// ... and one against the computer, which has the first turn
		await a.click("#cpTabTitle");
		await a.check("input[name=cpColor][value=w]");
		await a.fill("#cpLevelSlider", "1");
		await a.check("#cpRated");
		await shot(a, "rated-computer-choice");
		await a.click("#cpPlay");
		await a.waitForFunction(() => /^Wigner · computer/.test(document.getElementById("playerB")?.textContent ?? ""));
		await step(a, "clear");
		await play(a, "1w. e2e4");
		await step(a, "clear"); // (it has answered)
		await a.click("#panelButton");
		await a.click("#mpTabTitle");
		assert.equal(await text(a, "#mpOpponent"), "Computer (Wigner) (" + LEVEL_INFO.easy.elo + ")");
		await shot(a, "rated-computer");
		await a.reload(); // back into the same game
		await a.waitForFunction(() => /^Wigner · computer/.test(document.getElementById("playerB")?.textContent ?? ""));
		await step(a, "clear");
		await a.click("#panelButton");
		await a.click("#mpTabTitle");
		await a.click("#mpLeave");
		await a.click("#choiceYes");
		await a.waitForSelector("#mpStart:not([hidden])");

		// Both are in their games
		await a.goto(home + "games/?mine");
		await a.waitForFunction(() => document.querySelectorAll("#list > li").length == 2);
		assert.match(await text(a, "#list"), /computer \(Wigner\).*Black won: White left.*rating 980 → 94\d[^]*White against .* Black won by surrender · rating 1000 → 980/);
		await shot(a, "my-games");

		// Deleting the account
		await open(a);
		await a.click("#panelButton");
		await a.click("#acTabTitle");
		await a.click("#acDelete");
		await a.click("#choiceYes");
		await a.waitForSelector("#acOut:not([hidden])");
		await b.goto(home + "games/?mine");
		await b.waitForFunction(() => /Black against a deleted player/.test(document.getElementById("list")?.textContent ?? ""));
		assert.deepEqual(errors, []);
	} finally {
		await server.close();
	}
}

export { checkAccounts };
