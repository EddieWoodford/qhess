// Small helpers for the server's JSON requests (games-api.js, accounts.js)

const TOO_LARGE = Symbol("too large");

// A request's body as JSON: null if it isn't, TOO_LARGE if it is over maxBytes (the rest isn't read)
/** @param {import("node:http").IncomingMessage} req @param {number} maxBytes @returns {Promise<any>} */
async function readJson(req, maxBytes) {
	/** @type {Buffer[]} */
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > maxBytes) { return TOO_LARGE; }
		chunks.push(chunk);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		return null;
	}
}

// The value of a cookie the browser sent, or null
/** @param {import("node:http").IncomingMessage} req @param {string} name */
function readCookie(req, name) {
	for (const part of (req.headers.cookie ?? "").split(";")) {
		const i = part.indexOf("=");
		if (i > -1 && part.slice(0, i).trim() == name) { return part.slice(i + 1).trim(); }
	}
	return null;
}

// Did the request come from this computer (not another one on the network)?
/** @param {import("node:http").IncomingMessage} req */
function isFromThisComputer(req) {
	return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
}

export { readJson, readCookie, isFromThisComputer, TOO_LARGE };
