"use strict";

// The Account tab: signing in, and the signed-in player's name, rating and buttons. The tab is only there where one can
// sign in (account.js). setupAccount wires it all up; main.js calls it once.

import { onAccount, loadAccount, changeAccount } from "./account.js";
import { showChoice } from "./modals.js";
import { dom } from "./dom.js";

const SERVICE_NAMES = { google: "Google", microsoft: "Microsoft", email: "Email", dev: "Pretend sign-in" };

/** @param {import("./account.js").Account} account */
function drawAccount({ services, user }) {
	const els = dom.account;
	els.tabTitle.hidden = services.length == 0 && user === null;
	els.out.hidden = user !== null;
	els.in.hidden = user === null;
	els.devForm.hidden = !services.includes("dev");
	if (user === null) { return; }
	els.name.textContent = user.name;
	els.rating.textContent = user.rating + (user.ratedGames == 0 ? " (to start with)" : "");
	els.ratedGames.textContent = String(user.ratedGames);
	els.services.textContent = user.services.map(s => SERVICE_NAMES[s] ?? s).join(", ");
}

/** @param {string} text */
function say(text) {
	dom.account.message.textContent = text;
}

// A form that asks the server for something: `what` (accounts.js) with body(), then done()
/** @param {HTMLElement} form @param {string} what @param {() => object} body @param {() => void} [done] */
function onSubmit(form, what, body, done = () => {}) {
	form.addEventListener("submit", async e => {
		e.preventDefault();
		say("");
		const { error } = await changeAccount(what, body());
		if (error) { say(error); } else { done(); }
	});
}

/** @param {boolean} on */
function editName(on) {
	const els = dom.account;
	els.nameForm.hidden = !on;
	els.nameRow.hidden = on;
	say("");
	if (on) {
		els.nameInput.value = els.name.textContent ?? "";
		els.nameInput.select();
	}
}

function setupAccount() {
	const els = dom.account;
	onAccount(drawAccount);
	onSubmit(els.devForm, "dev", () => ({ as: els.devInput.value }));
	els.editName.addEventListener("click", () => editName(true));
	els.cancelName.addEventListener("click", () => editName(false));
	onSubmit(els.nameForm, "name", () => ({ name: els.nameInput.value }), () => editName(false));
	els.signOut.addEventListener("click", async () => say((await changeAccount("signout")).error ?? ""));
	els.delete.addEventListener("click", () => {
		showChoice({ text: "Delete your account? Your name, rating and sign-ins are deleted for good. Games you played stay, without your name. "
			+ "A rated game you're playing now is lost.", yes: "Delete my account", no: "Keep it" }, async sure => {
			if (sure) { say((await changeAccount("delete")).error ?? "Your account has been deleted."); }
		});
	});
	loadAccount();
}

export { setupAccount };
