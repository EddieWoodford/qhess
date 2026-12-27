// A browser signed in to a test server, as far as its cookies go (for the account and rated game tests)

import WebSocket from "ws";
import { TestClient } from "./test-client.js";

const SECRET = "a secret for the tests, 32 characters or more";

class Browser {
	/** @param {number} port */
	constructor(port) {
		this.origin = "http://localhost:" + port;
		/** @type {Map<string, string>} */
		this.cookies = new Map();
	}

	cookieHeader() {
		return [...this.cookies].map(([k, v]) => k + "=" + v).join("; ");
	}

	/** @param {Response} res */
	keepCookies(res) {
		for (const line of res.headers.getSetCookie()) {
			const [, name, value] = /** @type {RegExpExecArray} */ (/^([^=]+)=([^;]*)/.exec(line));
			if (value) { this.cookies.set(name, value); } else { this.cookies.delete(name); }
		}
	}

	/** @param {string} path @param {RequestInit} [options] */
	async fetch(path, options = {}) {
		const res = await fetch(new URL(path, this.origin), { redirect: "manual", ...options,
			headers: { ...(options.method == "POST" ? { Origin: this.origin } : {}), Cookie: this.cookieHeader(), .../** @type {any} */ (options.headers) } });
		this.keepCookies(res);
		return res;
	}

	/** @param {string} what @param {object} [body] @param {Record<string, string>} [headers] */
	post(what, body = {}, headers = {}) {
		return this.fetch("/api/account/" + what, { method: "POST", body: JSON.stringify(body), headers });
	}

	/** @param {string} [what] @returns {Promise<any>} */
	async get(what = "") {
		return (await this.fetch("/api/account" + (what && "/" + what))).json();
	}

	async user() {
		return (await this.get()).user;
	}

	/** @param {string} as */
	async signIn(as) {
		const res = await this.post("dev", { as });
		if (res.status != 200) { throw new Error("Couldn't sign in: " + res.status); }
		return this;
	}

	// A websocket player from this browser's page
	/** @param {string} name */
	async player(name) {
		const client = new TestClient(Number(new URL(this.origin).port), name);
		client.connect = url => new WebSocket(url, { headers: { Origin: this.origin, Cookie: this.cookieHeader() } });
		await client.open();
		return client;
	}
}

export { Browser, SECRET };
