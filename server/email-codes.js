// Signing in by email: a code is sent to the address, and typed into the same page. The address is only used to send it:
// what is remembered, for a few minutes and in memory, is its scrambled id (accounts.js identityKey).

import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Limit } from "./limits.js";

/** @typedef {(message: { to: string, subject: string, text: string }) => Promise<void>} SendEmail */

const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const CODE_MS = 10 * MINUTE;
// Wrong codes allowed for each one sent
const TRIES = 5;
// Codes sent: to one address (nobody's inbox should fill up; and so few that guessing them is hopeless), asked for from
// one place, and in all (the email service charges for them)
const TO_ADDRESS_HOUR = 4, TO_ADDRESS_DAY = 10, FROM_PLACE_HOUR = 15, ALL_DAY = 100;

class EmailCodes {
	/** @param {SendEmail} send @param {() => number} [now] */
	constructor(send, now = Date.now) {
		this.send = send;
		this.now = now;
		/** @type {Map<string, { key: string, code: string, tries: number, expires: number }>} */
		this.attempts = new Map(); // by the id in the browser's cookie
		this.limits = {
			address: [new Limit(TO_ADDRESS_HOUR, HOUR, now), new Limit(TO_ADDRESS_DAY, DAY, now)],
			place: [new Limit(FROM_PLACE_HOUR, HOUR, now)],
			all: [new Limit(ALL_DAY, DAY, now)],
		};
	}

	// Send a code to `email`, whose scrambled id is `key`, asked for from `place`. Returns { attempt }, an id for the browser's
	// cookie, or { error }.
	/** @param {string} email @param {string} key @param {string} place @returns {Promise<{ attempt?: string, error?: string }>} */
	async start(email, key, place) {
		const counts = [...this.limits.address.map(l => ({ l, id: key })), ...this.limits.place.map(l => ({ l, id: place })), ...this.limits.all.map(l => ({ l, id: "" }))];
		if (counts.some(({ l, id }) => l.over(id))) { return { error: "Too many codes have been sent. Try again later." }; }
		for (const { l, id } of counts) { l.add(id); }
		for (const [id, { expires }] of this.attempts) { // (oldest first)
			if (expires > this.now()) { break; }
			this.attempts.delete(id);
		}
		const code = String(randomInt(1000000)).padStart(6, "0");
		try {
			await this.send({ to: email, subject: "Your Qhess code: " + code,
				text: "Your code to sign in to Qhess is " + code + ". It works for 10 minutes.\n\nIf you didn't ask for it, you can ignore this email." });
		} catch {
			return { error: "The email couldn't be sent. Check the address, or try again later." };
		}
		const attempt = randomBytes(24).toString("base64url");
		this.attempts.set(attempt, { key, code, tries: 0, expires: this.now() + CODE_MS });
		return { attempt };
	}

	// The code typed into the browser with this attempt's cookie. Returns { key }, the scrambled id of the address it was sent to,
	// or { error }.
	/** @param {string | null} attemptId @param {unknown} code @returns {{ key: string, error?: undefined } | { key?: undefined, error: string }} */
	finish(attemptId, code) {
		const attempt = this.attempts.get(attemptId ?? "");
		if (!attempt || attempt.expires < this.now()) { return { error: "That code has run out. Ask for another." }; }
		const typed = typeof code == "string" ? code.replace(/\s/g, "") : "";
		if (!/^\d{6}$/.test(typed) || !timingSafeEqual(Buffer.from(typed), Buffer.from(attempt.code))) {
			if (++attempt.tries >= TRIES) { this.attempts.delete(/** @type {string} */ (attemptId)); }
			return { error: attempt.tries >= TRIES ? "That isn't the code. Ask for another." : "That isn't the code." };
		}
		this.attempts.delete(/** @type {string} */ (attemptId)); // (each only once)
		return { key: attempt.key };
	}
}

// An email address as typed, tidied so that one address is always the same one; null if it can't be one
/** @param {unknown} text */
function cleanEmail(text) {
	if (typeof text != "string") { return null; }
	const email = text.trim().normalize("NFKC").toLowerCase();
	return email.length <= 254 && /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\.]{2,}$/.test(email) ? email : null;
}

// Send emails with Resend (resend.com). from: "Qhess <signin@qhess.example>", at a domain set up there.
/** @param {string} apiKey @param {string} from @returns {SendEmail} */
function resend(apiKey, from) {
	return async ({ to, subject, text }) => {
		const res = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15000),
			headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" }, body: JSON.stringify({ from, to: [to], subject, text }) });
		await res.arrayBuffer();
		if (!res.ok) { throw new Error("HTTP " + res.status); } // (the answer may repeat the address: it isn't passed on)
	};
}

export { EmailCodes, cleanEmail, resend };
