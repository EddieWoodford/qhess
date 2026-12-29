// The board fills the screen's height (landscape) or width (portrait), and the text by it never makes it smaller or lies
// over it (run.js): playing the computer at the level that says the most. Throws if not.

import assert from "node:assert/strict";
import { startServer } from "../../server/server.js";

const GAP = 8; // style.css --gap, on each side of the board
const SCREENS = [{ width: 1536, height: 730 }, { width: 1280, height: 720 }, { width: 844, height: 390 }, { width: 390, height: 664 }, { width: 390, height: 844 }];

/** @param {import("playwright").Browser} browser */
async function checkLayout(browser) {
	const server = await startServer({ port: 0 });
	try {
		await Promise.all(SCREENS.map(async viewport => {
			const context = await browser.newContext({ viewport });
			const page = await context.newPage();
			await page.addInitScript(() => localStorage.setItem("qhess.demoOffered", "1"));
			await page.goto("http://localhost:" + server.port + "/");
			await page.waitForFunction(() => document.getElementById("prompt")?.textContent); // (the page has started)
			await page.click("#panelButton");
			await page.click("#cpTabTitle");
			await page.fill("#cpLevelSlider", "12");
			for (const color of ["w", "b"]) {
				await page.check("input[name=cpColor][value=" + color + "]");
				await page.click("#cpPlay");
				await page.waitForTimeout(400); // (the panel slides away)
				const box = async (/** @type {string} */ id) => /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator(id).boundingBox());
				const [board, controls, computer, you] = await Promise.all(["#board", ".controls", color == "w" ? "#playerB" : "#playerW", color == "w" ? "#playerW" : "#playerB"].map(box));
				const where = viewport.width + "x" + viewport.height + " as " + color + ": ";
				const { width, height } = viewport;
				assert.ok(Math.abs(board.height - (Math.min(width, height) - 2 * GAP)) < 1, where + "the board is " + board.height + " high");
				if (width > height) {
					assert.ok(controls.x + controls.width <= board.x && computer.x >= board.x + board.width && you.x >= board.x + board.width, where + "controls left, players right");
					assert.ok(computer.y + computer.height <= you.y, where + "the computer above you");
				} else {
					assert.ok(computer.y + computer.height <= board.y && you.y >= board.y + board.height && controls.y >= you.y + you.height, where + "computer, board, you, controls");
				}
				await page.click("#panelButton");
				await page.click("#cpLeave");
				await page.click("#choiceYes");
			}
			await context.close();
		}));
	} finally {
		await server.close();
	}
}

export { checkLayout };
