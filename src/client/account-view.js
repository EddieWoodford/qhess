"use strict";

// The Account tab: signing in, and the signed-in player's name, rating and buttons. The tab is only there where one can
// sign in (account.js). setupAccount wires it all up; main.js calls it once. It returns whether the panel should open.

import { getAccount, onAccount, loadAccount, changeAccount } from "./account.js";
import { serverUrl } from "./server-address.js";
import { showChoice } from "./modals.js";
import { dom } from "./dom.js";

const SERVICE_NAMES = { google: "Google", microsoft: "Microsoft", email: "Email", dev: "Pretend sign-in" };

// What the address says on the way back from a service (accounts.js), and what to tell the player about it
const SIGN_IN_PARAM = "signin";
const SIGN_IN_RESULTS = {
	ok: "",
	taken: "That already signs in another player. Sign out first to be that player.",
	cancelled: "You didn't sign in.",
	failed: "Signing in didn't work. Please try again.",
};

/** @param {HTMLElement} buttons @returns {HTMLButtonElement[]} */
const serviceButtons = buttons => [...buttons.querySelectorAll("button")];

/** @param {import("./account.js").Account} account */
function drawAccount({ services, user }) {
	const els = dom.account;
	els.tabTitle.hidden = services.length == 0 && user === null;
	els.out.hidden = user !== null;
	els.in.hidden = user === null;
	els.devForm.hidden = !services.includes("dev");
	for (const button of serviceButtons(els.signInButtons)) { button.hidden = !services.includes(button.dataset.service ?? ""); }
	for (const button of serviceButtons(els.linkButtons)) {
		button.hidden = !services.includes(button.dataset.service ?? "") || !!user?.services.includes(button.dataset.service ?? "");
	}
	els.email.hidden = !services.includes("email") || !!user?.services.includes("email");
	els.codeButton.textContent = user ? "Add" : "Sign in";
	if (els.codeForm.hidden) { els.emailNote.textContent = user ? "You can also sign in by email, with a code sent to you." : "Or by email: we send you a code, and don't keep the address."; }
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
	for (const button of [...serviceButtons(els.signInButtons), ...serviceButtons(els.linkButtons)]) {
		const path = "api/account/signin/" + button.dataset.service + (els.linkButtons.contains(button) ? "?link" : "");
		button.addEventListener("click", () => { location.href = serverUrl(path); });
	}
	onSubmit(els.emailForm, "email/send", () => ({ email: els.emailInput.value }), () => {
		els.codeForm.hidden = false;
		els.emailNote.textContent = "We've sent a code to " + els.emailInput.value.trim() + ". It can take a minute; check your junk mail too.";
		els.codeInput.focus();
	});
	onSubmit(els.codeForm, "email/check", () => ({ code: els.codeInput.value, link: getAccount().user !== null }), () => {
		els.codeForm.hidden = true;
		els.emailInput.value = els.codeInput.value = "";
		drawAccount(getAccount());
	});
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
	return showSignInResult();
}

// Back from signing in with a service: show the tab, saying how it went, and take it out of the address. Returns whether
// that was so.
function showSignInResult() {
	const url = new URL(location.href);
	const result = url.searchParams.get(SIGN_IN_PARAM);
	if (result === null) { return false; }
	url.searchParams.delete(SIGN_IN_PARAM);
	history.replaceState(null, "", url);
	say(SIGN_IN_RESULTS[result] ?? "");
	dom.account.tab.checked = true;
	return true;
}

export { setupAccount };
