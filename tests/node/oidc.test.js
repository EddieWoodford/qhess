// Signing in with Google or Microsoft (server/oidc.js, accounts.js), with a stand-in for them: a small OpenID Connect
// service that checks what it is asked and answers with signed tokens, as they do

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import * as jose from "jose";
import { startServer } from "../../server/server.js";
import { accountsConfig } from "../../server/accounts.js";
import { Browser, SECRET } from "./account-client.js";

let server, service, issuer;
const seen = { authorize: /** @type {URLSearchParams[]} */ ([]) };
const codes = new Map(); // code -> { sub, challenge, nonce, redirect_uri }
let person = "1001";     // who is signed in at the service
let spoil = /** @type {Record<string, unknown>} */ ({}); // claims to get wrong

before(async () => {
	const { publicKey, privateKey } = await jose.generateKeyPair("RS256");
	const jwk = { ...await jose.exportJWK(publicKey), kid: "k", alg: "RS256", use: "sig" };
	service = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? "", issuer);
		const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
		if (url.pathname == "/.well-known/openid-configuration") {
			return json(200, { issuer, authorization_endpoint: issuer + "/authorize", token_endpoint: issuer + "/token", jwks_uri: issuer + "/jwks",
				response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
				code_challenge_methods_supported: ["S256"] });
		}
		if (url.pathname == "/jwks") { return json(200, { keys: [jwk] }); }
		if (url.pathname == "/authorize") {
			seen.authorize.push(url.searchParams);
			const code = "code" + codes.size;
			codes.set(code, { sub: person, challenge: url.searchParams.get("code_challenge"), nonce: url.searchParams.get("nonce"), redirect: url.searchParams.get("redirect_uri") });
			res.writeHead(302, { Location: url.searchParams.get("redirect_uri") + "?" + new URLSearchParams({ code, state: url.searchParams.get("state") ?? "" }) });
			return res.end();
		}
		let body = "";
		for await (const chunk of req) { body += chunk; }
		const asked = new URLSearchParams(body);
		const code = codes.get(asked.get("code"));
		codes.delete(asked.get("code"));
		const verifier = createHash("sha256").update(asked.get("code_verifier") ?? "").digest("base64url");
		if (!code || code.challenge != verifier || code.redirect != asked.get("redirect_uri")) { return json(400, { error: "invalid_grant" }); }
		const now = Math.floor(Date.now() / 1000);
		const id_token = await new jose.SignJWT({ iss: issuer, aud: "qhess", sub: code.sub, iat: now, exp: now + 300, nonce: code.nonce, tid: "org", ...spoil })
			.setProtectedHeader({ alg: "RS256", kid: "k" }).sign(privateKey);
		return json(200, { access_token: "x", token_type: "Bearer", id_token });
	});
	await new Promise(done => service.listen(0, "127.0.0.1", () => done(undefined)));
	issuer = "http://127.0.0.1:" + service.address().port;
	const config = { clientId: "qhess", clientSecret: "shh", issuer, insecure: true };
	server = await startServer({ port: 0, accounts: { secret: SECRET, dev: true, services: { google: config, microsoft: config } } });
});
after(async () => {
	await server.close();
	service.close();
	service.closeAllConnections();
});

const location = async res => { await res.text(); assert.equal(res.status, 302); return res.headers.get("location"); };

// Go through signing in, as a browser would. Returns the page's address it ends at. change: alter the way back.
/** @param {Browser} b @param {string} path @param {(url: string) => string} [change] */
async function signIn(b, path, change = url => url) {
	const there = await location(await b.fetch("/api/account/signin/" + path));
	const back = await location(await fetch(there, { redirect: "manual" }));
	return location(await b.fetch(change(back)));
}

test("signing in with Google asks for nothing but who it is, and finds the same player each time", async () => {
	const a = new Browser(server.port);
	assert.deepEqual((await a.get()).services, ["google", "microsoft", "dev"]);
	assert.equal(await signIn(a, "google"), a.origin + "/?signin=ok");
	const asked = /** @type {URLSearchParams} */ (seen.authorize.at(-1));
	assert.deepEqual([asked.get("scope"), asked.get("redirect_uri")], ["openid", a.origin + "/api/account/callback/google"]);
	const user = await a.user();
	assert.deepEqual(user.services, ["google"]);
	assert.deepEqual([...a.cookies.keys()], ["qhess_session"]); // (the sign-in's own cookie is gone)
	const again = new Browser(server.port);
	await signIn(again, "google");
	assert.equal((await again.user()).name, user.name);
	const microsoft = new Browser(server.port); // (the same number there is someone else)
	await signIn(microsoft, "microsoft");
	assert.notEqual((await microsoft.user()).name, user.name);
});

test("what the service calls someone isn't stored", () => {
	const kept = JSON.stringify(server.archive.db.prepare("SELECT * FROM identities").all());
	assert.ok(kept.includes("google") && !kept.includes("1001"));
});

test("another sign-in can be added to a player, unless it is someone else's", async () => {
	person = "2002";
	const a = await new Browser(server.port).signIn("linker");
	assert.match(await signIn(a, "google?link"), /signin=ok$/);
	assert.deepEqual((await a.user()).services.sort(), ["dev", "google"]);
	const alone = new Browser(server.port);
	await signIn(alone, "google");
	assert.equal((await alone.user()).name, (await a.user()).name);
	person = "1001";
	assert.match(await signIn(a, "google?link"), /signin=taken$/);
});

test("a way back that isn't this browser's own sign-in is refused", async () => {
	person = "3003";
	const failed = async (change, path = "google") => {
		const b = new Browser(server.port);
		assert.match(/** @type {string} */ (await signIn(b, path, url => change(url, b))), /signin=failed$/);
		assert.equal(await b.user(), null);
	};
	await failed(url => url.replace(/state=[^&]*/, "state=other"));
	await failed((url, b) => { b.cookies.clear(); return url; });              // (someone else's link)
	await failed(url => url.replace("callback/google", "callback/microsoft"));
	await failed(url => url.replace(/code=[^&]*/, "code=made-up"));
	for (const wrong of [{ nonce: "other" }, { aud: "another-app" }, { iss: "https://evil.example" }, { exp: 1 }]) {
		spoil = wrong;
		await failed(url => url);
	}
	spoil = {};
	// Coming back twice
	const b = new Browser(server.port);
	let back = "";
	await signIn(b, "google", url => back = url);
	assert.match(/** @type {string} */ (await location(await b.fetch(back))), /signin=failed$/);
	// Turning back at the service
	assert.match(/** @type {string} */ (await signIn(b, "google", url => url.replace(/\?.*/, "?error=access_denied"))), /signin=cancelled$/);
});

test("the settings switch each service on, once there is a secret", () => {
	const env = { QHESS_GOOGLE_CLIENT_ID: "a", QHESS_GOOGLE_CLIENT_SECRET: "b", QHESS_MICROSOFT_CLIENT_ID: "c" };
	assert.deepEqual(accountsConfig({ ...env, QHESS_ID_SECRET: SECRET })?.services, { google: { clientId: "a", clientSecret: "b" } });
	assert.deepEqual(accountsConfig({ ...env, QHESS_DEV_LOGIN: "1" })?.services, {});
});
