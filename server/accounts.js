// Signing in, over HTTP. Optional: without the settings below (accountsConfig) nobody can, and the page doesn't offer it.
//
//   GET  /api/account            { services, user }: how one can sign in here ([]: not at all), and who is signed in:
//                                { name, rating, ratedGames, services } or null
//   GET  /api/account/games      the signed-in player's games, newest first: { games }
//   GET  /api/account/signin/google (or microsoft)   the browser goes here to sign in there (oidc.js). ?link: whoever is
//                                signed in already can sign in this way too
//   GET  /api/account/callback/google   ... and comes back here, which sends it on to the page, with ?signin= one of
//                                "ok", "taken" (link: it's another player's), "cancelled", "failed"
//   POST /api/account/name       { name }: change it. 400 { error } if it won't do
//   POST /api/account/signout
//   POST /api/account/delete     delete the account (users.js delete)
//   POST /api/account/email/send    { email }: send a code there (email-codes.js)
//   POST /api/account/email/check   { code, link }: ... and sign in with it
//   POST /api/account/dev        { as, link }: the pretend sign-in (below)
//
// Nothing personal is kept: what a sign-in service calls someone is scrambled (identityKey) before it is stored.
//
// The page may be at another address than this server (https://qhess.example and https://api.qhess.example: the same site,
// so the cookie goes along). Only the page's address and this server's own may use the cookie (allowedOrigin):
// other apps on the same domain can't.
//
// The pretend sign-in ("dev") is for trying this out on the computer the server runs on: any word signs you in as
// the player of that name. It answers only that computer, at a localhost address.

import { createHmac } from "node:crypto";
import { UserStore, DELETED, SESSION_MS } from "./users.js";
import { readJson, readCookie, isFromThisComputer, TOO_LARGE } from "./http.js";
import { Limit, addressOf } from "./limits.js";
import { SignInServices } from "./oidc.js";
import { EmailCodes, cleanEmail, resend } from "./email-codes.js";
import { Ratings } from "./ratings.js";

/** @typedef {import("node:http").IncomingMessage} Request */
/** @typedef {import("node:http").ServerResponse} Response */
/**
 * @typedef {object} AccountsConfig
 * @property {string} secret  scrambles the ids (see identityKey). Changing it loses everyone's account.
 * @property {string | null} [serverUrl]  this server's address, as the browser sees it; null: a localhost one
 * @property {string | null} [pageUrl]  the page's, if it is another
 * @property {Record<string, import("./oidc.js").ServiceConfig>} [services]  google and microsoft: this app's registration there
 * @property {import("./email-codes.js").SendEmail | null} [sendEmail]  sends the codes for signing in by email
 * @property {boolean} [dev]  offer the pretend sign-in
 */

const ACCOUNT_PATH = "/api/account";
const MAX_BODY_BYTES = 4096;
const REQUESTS_A_MINUTE = 60;
const TAKEN = "That already signs in another player";
const LOCAL_SECRET = "only for trying it out on this computer";

// The settings, from environment variables; null if signing in isn't set up:
//   QHESS_ID_SECRET    at least 32 characters, any
//   QHESS_SERVER_URL   e.g. https://qhess-production.up.railway.app
//   QHESS_PAGE_URL     only if the page is at another address, on the same site
//   QHESS_GOOGLE_CLIENT_ID, QHESS_GOOGLE_CLIENT_SECRET, and the same for MICROSOFT: this app's registration there
//   QHESS_EMAIL_API_KEY, QHESS_EMAIL_FROM   for signing in by email: a Resend key, and who the emails are from
//   QHESS_DEV_LOGIN=1  the pretend sign-in (start.bat sets it). Email codes are then shown in the server's window, if they
//                      can't be sent.
/** @param {Record<string, string | undefined>} env @param {(text: string) => void} [log] @returns {AccountsConfig | null} */
function accountsConfig(env, log = () => {}) {
	const dev = env.QHESS_DEV_LOGIN == "1";
	const secret = env.QHESS_ID_SECRET ?? "";
	if (secret && secret.length < 32) {
		log("Signing in is off: QHESS_ID_SECRET must be at least 32 characters");
		return null;
	}
	if (!secret && !dev) { return null; }
	/** @type {Record<string, import("./oidc.js").ServiceConfig>} */
	const services = {};
	for (const service of ["google", "microsoft"]) {
		const clientId = env["QHESS_" + service.toUpperCase() + "_CLIENT_ID"], clientSecret = env["QHESS_" + service.toUpperCase() + "_CLIENT_SECRET"];
		if (!clientId || !clientSecret) { continue; }
		if (secret) { services[service] = { clientId, clientSecret }; } else { log("Signing in with " + service + " is off: it needs QHESS_ID_SECRET"); }
	}
	let sendEmail = secret && env.QHESS_EMAIL_API_KEY && env.QHESS_EMAIL_FROM ? resend(env.QHESS_EMAIL_API_KEY, env.QHESS_EMAIL_FROM) : null;
	if (!sendEmail && dev) { sendEmail = async ({ subject }) => log("(Email not sent) " + subject); }
	return { secret: secret || LOCAL_SECRET, sendEmail, services, serverUrl: env.QHESS_SERVER_URL || null, pageUrl: env.QHESS_PAGE_URL || null, dev };
}

class Accounts {
	/**
	 * @param {{ archive: import("./archive.js").GameArchive, config: AccountsConfig, log?: (text: string) => void,
	 *   beforeDelete?: (userId: string) => Promise<void> }} options  beforeDelete: end the user's games
	 */
	constructor({ archive, config, log = () => {}, beforeDelete = async () => {} }) {
		this.archive = archive;
		this.config = config;
		this.log = log;
		this.beforeDelete = beforeDelete;
		this.users = new UserStore(archive);
		this.ratings = new Ratings(this.users);
		this.external = new SignInServices(config.services ?? {});
		this.emailCodes = config.sendEmail ? new EmailCodes(config.sendEmail, this.users.now) : null;
		this.requests = new Limit(REQUESTS_A_MINUTE);
		this.origins = [config.serverUrl, config.pageUrl].flatMap(url => url ? [new URL(url).origin] : []);
		// Over https the cookie is locked to this very address (__Host-), so no other app on the domain can read or set it
		this.secure = config.serverUrl?.startsWith("https:") ?? false;
		this.cookie = this.secure ? "__Host-qhess" : "qhess_session";
		this.attemptCookie = this.cookie + "_signin"; // (while signing in with Google or Microsoft, or by email)
	}

	// What is stored in place of `id`, what a service calls someone
	/** @param {string} service @param {string} id */
	identityKey(service, id) {
		return createHmac("sha256", this.config.secret).update(service + ":" + id).digest("hex");
	}

	////////////////////////////////
	// Who is asking
	////////////////////////////////

	// The address of the page the request comes from, if it may use the cookie; else null
	/** @param {Request} req */
	allowedOrigin(req) {
		const origin = req.headers.origin;
		if (!origin) { return null; }
		const own = !this.config.serverUrl && origin == "http://" + req.headers.host;
		return own || this.origins.includes(origin) ? origin : null;
	}

	// Which pages may read the answer: any may, but only an allowed one with its cookie
	/** @param {Request} req @returns {Record<string, string>} */
	corsHeaders(req) {
		const origin = this.allowedOrigin(req);
		return origin ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Vary": "Origin" }
			: { "Access-Control-Allow-Origin": "*", "Vary": "Origin" };
	}

	// The user signed in on the page that sent this request (or opened this websocket), or null. A request that says it
	// is from another page is nobody's. One that doesn't say can only be read by this address's own page, so `safe`
	// (it changes nothing) will do.
	/** @param {Request} req @param {{ safe?: boolean }} [options] */
	userOf(req, { safe = false } = {}) {
		const trusted = req.headers.origin ? this.allowedOrigin(req) !== null : safe;
		return trusted ? this.users.bySession(readCookie(req, this.cookie)) : null;
	}

	/** @param {Request} req */
	isLocal(req) {
		return isFromThisComputer(req) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "");
	}

	// How this browser can sign in
	/** @param {Request} req @returns {string[]} */
	services(req) {
		const local = this.isLocal(req);
		return [...(this.config.serverUrl || local ? [...Object.keys(this.external.services), ...(this.emailCodes ? ["email"] : [])] : []), ...(this.config.dev && local ? ["dev"] : [])];
	}

	////////////////////////////////
	// Cookies
	////////////////////////////////

	/** @param {Response} res @param {string} name @param {string} value @param {number} ms */
	setCookie(res, name, value, ms) {
		res.appendHeader("Set-Cookie", name + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + Math.floor(ms / 1000) + (this.secure ? "; Secure" : ""));
	}

	/** @param {Response} res @param {string} userId */
	startSession(res, userId) {
		this.setCookie(res, this.cookie, this.users.startSession(userId), SESSION_MS);
	}

	// This way of signing in has worked: sign the browser in, or, if someone is signed in already and asked to, let them sign
	// in this way too. Returns false if that isn't possible because it is another player's.
	/** @param {Response} res @param {string} service @param {string} key  from identityKey @param {string | null} [linkTo] a user's id */
	finishSignIn(res, service, key, linkTo = null) {
		if (linkTo !== null && this.users.get(linkTo)) { return this.users.link(linkTo, key, service); }
		this.startSession(res, this.users.signIn(key, service).id);
		return true;
	}

	// GET signin/<service> and callback/<service>: the browser on its way to a service, and back
	/** @param {Request} req @param {Response} res @param {URL} url @param {string} step @param {string} service */
	async externalSignIn(req, res, url, step, service) {
		const own = this.config.serverUrl ?? "http://" + req.headers.host;
		const goTo = (/** @type {string} */ address) => {
			res.writeHead(302, { Location: address, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
			res.end();
		};
		const toPage = (/** @type {string} */ result) => goTo(new URL("/?signin=" + result, this.config.pageUrl ?? own).href);
		try {
			if (step == "signin") {
				const linkTo = url.searchParams.has("link") ? this.userOf(req, { safe: true })?.id ?? null : null;
				const { url: there, attempt } = await this.external.start(service, new URL(ACCOUNT_PATH + "/callback/" + service, own).href, linkTo);
				this.setCookie(res, this.attemptCookie, attempt, 10 * 60 * 1000);
				return goTo(there);
			}
			const attempt = readCookie(req, this.attemptCookie);
			this.setCookie(res, this.attemptCookie, "", 0);
			if (url.searchParams.get("error") == "access_denied") { return toPage("cancelled"); }
			const { id, linkTo } = await this.external.finish(service, attempt, url.search);
			return toPage(this.finishSignIn(res, service, this.identityKey(service, id), linkTo) ? "ok" : "taken");
		} catch (/** @type {any} */ err) {
			this.log("Signing in with " + service + " failed: " + (err?.code ?? "") + " " + err?.message);
			return toPage("failed");
		}
	}

	////////////////////////////////
	// Requests
	////////////////////////////////

	/** @param {Request} req @param {Response} res */
	async handle(req, res) {
		const url = new URL(req.url ?? "", "http://localhost");
		const what = url.pathname.slice(ACCOUNT_PATH.length + 1);
		const answer = (/** @type {number} */ status, /** @type {object} */ body) => {
			res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...this.corsHeaders(req) });
			res.end(JSON.stringify(body));
		};
		if (req.method == "GET") {
			const user = this.userOf(req, { safe: true });
			if (what == "") {
				const token = readCookie(req, this.cookie);
				if (user && token && this.users.extendSession(token)) { this.setCookie(res, this.cookie, token, SESSION_MS); }
				return answer(200, { services: this.services(req), user: user && this.describe(user) });
			}
			if (what == "games") {
				return user ? answer(200, { games: this.gamesOf(user.id) }) : answer(401, { error: "You're not signed in" });
			}
			const [step, service] = what.split("/");
			if ((step == "signin" || step == "callback") && this.external.services[service] && this.services(req).includes(service)) {
				return this.externalSignIn(req, res, url, step, service);
			}
			return answer(404, { error: "Not found" });
		}
		if (req.method != "POST") { return answer(405, { error: "Method not allowed" }); }
		if (this.allowedOrigin(req) === null) { return answer(403, { error: "Not from this page" }); }
		const address = addressOf(req);
		if (this.requests.over(address)) { return answer(429, { error: "Too many tries. Wait a minute." }); }
		this.requests.add(address);
		const body = await readJson(req, MAX_BODY_BYTES);
		if (body === TOO_LARGE) {
			res.setHeader("Connection", "close"); // and don't read the rest
			return answer(413, { error: "Too large" });
		}
		if (body === null || typeof body != "object") { return answer(400, { error: "Not JSON" }); }

		const user = this.userOf(req);
		const linkTo = body.link === true && user ? user.id : null; // (add this way of signing in to the user's own)
		if (what == "dev" && this.services(req).includes("dev")) {
			const as = typeof body.as == "string" ? body.as.trim().toLowerCase().slice(0, 50) : "";
			if (!as) { return answer(400, { error: "Type any word" }); }
			return this.finishSignIn(res, "dev", this.identityKey("dev", as), linkTo) ? answer(200, {}) : answer(409, { error: TAKEN });
		}
		if (this.emailCodes && what.startsWith("email/") && this.services(req).includes("email")) {
			if (what == "email/send") {
				const email = cleanEmail(body.email);
				if (email === null) { return answer(400, { error: "That isn't an email address" }); }
				const { attempt, error } = await this.emailCodes.start(email, this.identityKey("email", email), address);
				if (attempt === undefined) { return answer(400, { error }); }
				this.setCookie(res, this.attemptCookie, attempt, 10 * 60 * 1000);
				return answer(200, {});
			}
			const { key, error } = this.emailCodes.finish(readCookie(req, this.attemptCookie), body.code);
			if (key === undefined) { return answer(400, { error }); }
			this.setCookie(res, this.attemptCookie, "", 0);
			return this.finishSignIn(res, "email", key, linkTo) ? answer(200, {}) : answer(409, { error: TAKEN });
		}
		if (!user) { return answer(401, { error: "You're not signed in" }); }
		if (what == "name") {
			const error = this.users.rename(user.id, body.name);
			return error === null ? answer(200, {}) : answer(400, { error });
		}
		if (what == "signout") {
			this.users.endSession(/** @type {string} */ (readCookie(req, this.cookie)));
			this.setCookie(res, this.cookie, "", 0);
			return answer(200, {});
		}
		if (what == "delete") {
			await this.beforeDelete(user.id);
			this.users.delete(user.id);
			this.setCookie(res, this.cookie, "", 0);
			this.log("An account was deleted");
			return answer(200, {});
		}
		return answer(404, { error: "Not found" });
	}

	/** @param {import("./users.js").User} user */
	describe(user) {
		return { name: user.name, rating: Math.round(user.rating), ratedGames: user.rated_games, services: this.users.providers(user.id) };
	}

	// A user's games for their own page: with the opponent's name ("" if they have deleted their account, null if
	// they weren't signed in), and what a rated one did to the user's rating
	/** @param {string} userId */
	gamesOf(userId) {
		return this.archive.gamesOf(userId).map(game => ({
			...game,
			rating: this.ratings.changeOf(game.id, game.side ?? game.color),
			opponent: game.opponent === null ? null : game.opponent == DELETED ? "" : this.users.get(game.opponent)?.name ?? "",
		}));
	}
}

// What answers when nobody can sign in
const NO_ACCOUNTS = { services: [], user: null };

export { Accounts, accountsConfig, ACCOUNT_PATH, NO_ACCOUNTS };
