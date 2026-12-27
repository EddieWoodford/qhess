"use strict";

// Who is signed in (server/accounts.js), for the Account tab (account-view.js) and the rest of the page. Nobody can be
// where the page's server has signing in switched off, or the page is at an address the server's cookie doesn't reach
// (server-address.js hasAccounts).

import { serverUrl, hasAccounts } from "./server-address.js";

/**
 * @typedef {{ name: string, rating: number, ratedGames: number, services: string[] }} AccountUser
 * @typedef {{ services: string[], user: AccountUser | null }} Account  services: the ways to sign in here ([]: none)
 */

/** @type {Account} */
let account = { services: [], user: null };
/** @type {((account: Account) => void)[]} */
const listeners = [];

const getAccount = () => account;

// listener(account) is called now, and whenever it changes
/** @param {(account: Account) => void} listener */
function onAccount(listener) {
	listeners.push(listener);
	listener(account);
}

// Ask the server who is signed in. (If it can't be reached, whoever was still is.)
async function loadAccount() {
	if (!hasAccounts()) { return; }
	try {
		const res = await fetch(serverUrl("api/account"), { credentials: "include" });
		if (!res.ok) { return; }
		account = await res.json();
	} catch {
		return;
	}
	for (const listener of listeners) { listener(account); }
}

// Do something with the account ("name", "signout"...: accounts.js), then see how it now is. Returns the server's
// answer, or { error } saying why not.
/** @param {string} what @param {object} [body] @returns {Promise<{ error?: string }>} */
async function changeAccount(what, body = {}) {
	/** @type {{ error?: string }} */
	let answer;
	try {
		const res = await fetch(serverUrl("api/account/" + what), { method: "POST", credentials: "include", body: JSON.stringify(body) });
		answer = await res.json();
	} catch {
		return { error: "Couldn't reach the server. Try again." };
	}
	await loadAccount();
	return answer;
}

// The signed-in player's games, newest first (accounts.js gamesOf)
async function readMyGames() {
	const res = await fetch(serverUrl("api/account/games"), { credentials: "include" });
	if (!res.ok) { throw new Error("Couldn't get your games"); }
	return /** @type {ReturnType<import("../../server/accounts.js").Accounts["gamesOf"]>} */ ((await res.json()).games);
}

export { getAccount, onAccount, loadAccount, changeAccount, readMyGames };
