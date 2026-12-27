// Signing in with Google or Microsoft: OpenID Connect (the openid-client package), asking only who someone is ("openid"),
// not their name or email address. The browser goes to the service (start), and comes back with a code (finish) that
// this server swaps for the id the service knows them by.

import { randomBytes } from "node:crypto";
import * as openid from "openid-client";

/** @typedef {{ clientId: string, clientSecret: string, issuer?: string, insecure?: boolean }} ServiceConfig  issuer,
 * insecure (http): the tests' stand-in */
/** @typedef {{ service: string, linkTo: string | null, state: string, nonce: string, verifier: string, returnTo: string, expires: number }} Attempt */

const ISSUERS = {
	google: "https://accounts.google.com",
	microsoft: "https://login.microsoftonline.com/common/v2.0", // (work, school and personal accounts)
};
// How long someone may take over it, and how many may be at it at once
const ATTEMPT_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5000;

class SignInServices {
	/** @param {Record<string, ServiceConfig>} services */
	constructor(services) {
		this.services = services;
		/** @type {Map<string, Promise<openid.Configuration>>} */
		this.configs = new Map();
		// The sign-ins under way, by the id in the browser's cookie (in memory: after a restart, one starts again)
		/** @type {Map<string, Attempt>} */
		this.attempts = new Map();
	}

	// What the service says about itself (its addresses and keys), asked once
	/** @param {string} service */
	config(service) {
		let config = this.configs.get(service);
		if (!config) {
			const { clientId, clientSecret, issuer = ISSUERS[/** @type {keyof typeof ISSUERS} */ (service)], insecure } = this.services[service];
			config = openid.discovery(new URL(issuer), clientId, clientSecret, undefined, insecure ? { execute: [openid.allowInsecureRequests] } : undefined);
			config.catch(() => this.configs.delete(service)); // (ask again next time)
			this.configs.set(service, config);
		}
		return config;
	}

	// Where to send the browser to sign in, and the id of this attempt, for its cookie. returnTo: this server's address for
	// the way back, as registered with the service. linkTo: the user to add this sign-in to, or null.
	/** @param {string} service @param {string} returnTo @param {string | null} linkTo */
	async start(service, returnTo, linkTo) {
		const config = await this.config(service);
		const attempt = { service, linkTo, returnTo, state: openid.randomState(), nonce: openid.randomNonce(), verifier: openid.randomPKCECodeVerifier(),
			expires: Date.now() + ATTEMPT_MS };
		const url = openid.buildAuthorizationUrl(config, { redirect_uri: returnTo, scope: "openid", state: attempt.state, nonce: attempt.nonce,
			code_challenge: await openid.calculatePKCECodeChallenge(attempt.verifier), code_challenge_method: "S256" });
		for (const [id, { expires }] of this.attempts) { // (oldest first)
			if (expires > Date.now() && this.attempts.size < MAX_ATTEMPTS) { break; }
			this.attempts.delete(id);
		}
		const id = randomBytes(24).toString("base64url");
		this.attempts.set(id, attempt);
		return { url: url.href, attempt: id };
	}

	// The browser is back, with `query`. Returns what the service calls this person, and linkTo as given to start. Throws if
	// it isn't an attempt of this browser's, or the service doesn't vouch for it.
	/** @param {string} service @param {string | null} attemptId @param {string} query */
	async finish(service, attemptId, query) {
		const attempt = this.attempts.get(attemptId ?? "");
		if (!attempt || attempt.service != service || attempt.expires < Date.now()) { throw new Error("no such sign-in under way"); }
		this.attempts.delete(/** @type {string} */ (attemptId)); // (each only once)
		const tokens = await openid.authorizationCodeGrant(await this.config(service), new URL(query, attempt.returnTo),
			{ expectedState: attempt.state, expectedNonce: attempt.nonce, pkceCodeVerifier: attempt.verifier, idTokenExpected: true });
		const claims = /** @type {openid.IDToken} */ (tokens.claims());
		// (Microsoft's ids are each organisation's own; tid says which)
		return { id: service == "microsoft" ? claims.tid + ":" + claims.sub : claims.sub, linkTo: attempt.linkTo };
	}
}

export { SignInServices };
