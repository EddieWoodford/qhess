// The board fills the screen's height, but for the buttons under it (landscape), or its width (portrait), and the text by it never makes it smaller or lies
// over it (run.js): playing the computer at the level that says the most. And what every level does is said without being cut
// off, with the side panel open or not; and the side panel leaves the rest laid out as a screen that size. Throws if not.

import assert from "node:assert/strict";
import { startServer } from "../../server/server.js";

const GAP = 8; // style.css --gap, on each side of the board
const SCREENS = [{ width: 1536, height: 730 }, { width: 1280, height: 720 }, { width: 844, height: 390 }, { width: 390, height: 664 }, { width: 390, height: 844 },
	{ width: 320, height: 568 }, { width: 360, height: 616 }, { width: 1024, height: 768 }, { width: 1440, height: 1024 }, { width: 320, height: 1024 }];
/** @type {Record<string, string>} what the first button says, where it doesn't depend on the font */
const LABELS = { "1536x730": "Add Potential Check", "320x1024": "Add Potential Check", "320x568": "Add Potential Check" };
const SIDE_BY_SIDE = ["1536x730", "1280x720", "844x390", "1024x768", "1440x1024"]; // the move buttons, as one above the other would make the board smaller

/** @param {import("playwright").Browser} browser */
async function checkLayout(browser) {
	const server = await startServer({ port: 0 });
	try {
		await checkWidths(browser, server.port);
		await Promise.all(SCREENS.map(async viewport => {
			const touch = Math.min(viewport.width, viewport.height) < 500; // (bigger text)
			const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
			const page = await context.newPage();
			await page.addInitScript(() => localStorage.setItem("qhess.demoOffered", "1"));
			await page.goto("http://localhost:" + server.port + "/");
			await page.waitForFunction(() => document.getElementById("prompt")?.textContent); // (the page has started)
			const size = viewport.width + "x" + viewport.height;
			const names = () => page.evaluate(() => (document.getElementById("playerW")?.innerText ?? "") + document.getElementById("playerB")?.innerText);
			assert.equal(await names(), "", size + ": no names with both sides on one screen");
			assert.equal(await page.isVisible("#prompt"), false, size + ": no helper text unless it is switched on");
			const [one, two] = await Promise.all(["#sideButton1", "#sideButton2"].map(id => page.locator(id).boundingBox()));
			assert.equal(/** @type {any} */ (one).y != /** @type {any} */ (two).y, !SIDE_BY_SIDE.includes(size), size + ": the buttons stacked");
			// In full where it fits on one line, else in short (the game starts at Black's move 0)
			const label = await page.innerText("#sideButton1");
			assert.equal(label, LABELS[size] ?? label, size + ": the button's label");
			assert.ok(/** @type {any} */ (one).height < 52, size + ": \"" + label + "\" on one line");
			if (size == "1440x1024") {
				await page.click("#panelButton");
				await page.waitForTimeout(400);
				const [board, controls] = await Promise.all(["#board", ".controls"].map(id => page.locator(id).boundingBox()));
				assert.ok(/** @type {any} */ (controls).y >= /** @type {any} */ (board).y + /** @type {any} */ (board).height, size + ": beside the panel, laid out as a tall screen");
				await page.click("#panelButton");
				await page.waitForTimeout(400);
			}
			await page.click("#panelButton");
			await page.click("#cpTabTitle");
			await page.fill("#cpLevelSlider", "12");
			for (const color of ["w", "b"]) {
				await page.check("input[name=cpColor][value=" + color + "]");
				await page.click("#cpPlay");
				await page.waitForTimeout(400); // (the panel slides away, and the board turns)
				await page.waitForFunction(() => document.getAnimations().every(a => a.playState != "running") && !document.querySelector(".board.turning"));
				const box = async (/** @type {string} */ id) => /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator(id).boundingBox());
				const [board, controls, computer, you] = await Promise.all(["#board", ".controls", color == "w" ? "#playerB" : "#playerW", color == "w" ? "#playerW" : "#playerB"].map(box));
				const where = viewport.width + "x" + viewport.height + " as " + color + ": ";
				const { width, height } = viewport;
				const full = width > height ? height - 3 * GAP - controls.height : width - 2 * GAP;
				assert.ok(Math.abs(board.height - full) < 1, where + "the board is " + board.height + " high, not " + full);
				assert.ok(controls.y >= board.y + board.height, where + "the controls under the board");
				const buttons = await box("#statusButtons");
				assert.ok(Math.abs(buttons.width - board.width) <= 1 && Math.abs(buttons.x - board.x) <= 1, where + "the buttons as wide as the board: " + buttons.width + ", " + board.width);
				const bar = await box("#cpBar");
				assert.ok(bar.x + bar.width <= board.x || bar.y >= board.y + board.height && you.y >= bar.y + bar.height, where + "the bar beside the board, or between it and you");
				if (width > height) {
					assert.ok(computer.x >= board.x + board.width && you.x >= board.x + board.width, where + "players right");
					assert.ok(computer.y + computer.height <= you.y, where + "the computer above you");
				} else {
					assert.ok(computer.y + computer.height <= board.y && you.y >= board.y + board.height && controls.y >= you.y + you.height, where + "computer, board, you, controls");
				}
				await page.click("#panelButton");
				await page.click("#cpLeave");
				await page.click("#choiceYes");
			}
			const said = await page.evaluate(everyLevel);
			const where = viewport.width + "x" + viewport.height + " ";
			assert.deepEqual(said.filter(s => s.cut).map(s => where + s.what), [], "cut off");
			assert.deepEqual(said.filter(s => s.lines == 0 && !(s.open && viewport.height < 400)).map(s => where + s.what), [], "nothing said of how it plays");
			if (process.env.LAYOUT_LOG) { console.log(where + said.map(s => s.lines + (s.brief ? "b" : "")).join(" ")); }
			await context.close();
		}));
	} finally {
		await server.close();
	}
}

// A window made wider bit by bit: the board stays in the middle and never jumps in size, nobody named or against the computer. And
// a button pointed at in the side panel, scrolled to its end, brings up no scrollbar
/** @param {import("playwright").Browser} browser @param {number} port */
async function checkWidths(browser, port) {
	const context = await browser.newContext({ viewport: { width: 1200, height: 700 } });
	const page = await context.newPage();
	await page.addInitScript(() => localStorage.setItem("qhess.demoOffered", "1"));
	await page.goto("http://localhost:" + port + "/");
	await page.waitForFunction(() => document.getElementById("prompt")?.textContent);
	for (const playing of [false, true]) {
		if (playing) {
			await page.setViewportSize({ width: 1200, height: 700 });
			await page.click("#panelButton");
			await page.click("#cpTabTitle");
			await page.click("#cpPlay");
			await page.waitForTimeout(400);
		}
		let last = 0;
		for (let width = 700; width <= 1100; width += 20) {
			await page.setViewportSize({ width, height: 700 });
			await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
			const board = /** @type {any} */ (await page.locator("#board").boundingBox());
			const where = width + "x700" + (playing ? ", playing: " : ": ");
			assert.ok(Math.abs(board.x + board.width / 2 - width / 2) <= 1, where + "the board in the middle, is at " + board.x + ", " + board.width + " wide");
			assert.ok(!last || Math.abs(board.width - last) <= 41, where + "the board jumps from " + last + " to " + board.width);
			last = board.width;
		}
	}
	await page.setViewportSize({ width: 1200, height: 500 });
	await page.click("#panelButton");
	await page.click("label[for=tabSettings]");
	await page.waitForTimeout(400);
	const reset = page.locator("#settingsTab .settings-buttons button");
	await reset.scrollIntoViewIfNeeded();
	const room = () => page.evaluate(() => { const tab = /** @type {HTMLElement} */ (document.getElementById("settingsTab")); return [tab.scrollWidth - tab.clientWidth, tab.scrollHeight]; });
	const before = await room();
	await reset.hover();
	await page.waitForTimeout(400);
	assert.deepEqual(await room(), before, "pointing at Reset to defaults makes no scrollbar");
	assert.equal(before[0], 0, "the Settings tab doesn't scroll sideways");
	await context.close();
}

// In the page: each level by the board, the panel closed and open
async function everyLevel() {
	const from = (/** @type {string} */ file) => import(new URL("src/client/" + file, document.baseURI).href);
	const { drawPlayers } = await from("players-view.js");
	const { LEVEL_INFO } = await from("level-info.js");
	const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
	el("cpBar").hidden = false;
	const said = [];
	for (const open of [false, true]) {
		document.body.classList.toggle("panel-open", open);
		await new Promise(done => setTimeout(done, 400));
		for (const level of Object.keys(LEVEL_INFO)) {
			drawPlayers({ multiplayer: null, computer: { color: "w", level }, tour: false });
			const player = el("playerB");
			const lines = player.querySelectorAll("li").length;
			said.push({ what: level + (open ? ", panel open" : ""), open, lines, brief: lines > 0 && !player.textContent?.includes((LEVEL_INFO[level].playing ?? LEVEL_INFO[level].notes)[0]),
				cut: player.scrollHeight > player.clientHeight });
		}
	}
	return said;
}

export { checkLayout };
