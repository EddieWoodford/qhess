// Counts how often each address (or anything else with a name) does something, to stop it being done too often.
// Kept in memory only.

const MINUTE = 60 * 1000;

// over(key): has it been done `limit` times in the last `windowMs` or so? add(key): it is done once more.
class Limit {
	/** @param {number} limit @param {number} [windowMs] @param {() => number} [now] */
	constructor(limit, windowMs = MINUTE, now = Date.now) {
		this.limit = limit;
		this.windowMs = windowMs;
		this.now = now;
		/** @type {Map<string, number>} */
		this.counts = new Map();
		this.since = 0;
	}

	/** @param {string} key */
	over(key) {
		if (this.now() - this.since > this.windowMs) {
			this.counts.clear();
			this.since = this.now();
		}
		return (this.counts.get(key) ?? 0) >= this.limit;
	}

	/** @param {string} key */
	add(key) {
		this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
	}
}

// Whose request it is. (Behind Railway's proxy every connection is the proxy's; it says whose it is.)
/** @param {import("node:http").IncomingMessage} req */
function addressOf(req) {
	return String(req.headers["x-real-ip"] ?? req.socket.remoteAddress);
}

export { Limit, addressOf, MINUTE };
