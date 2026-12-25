// Elo ratings from a set of games: the ones that make the results likeliest, all fitted at once (so the order of the
// games doesn't matter). A gap of g means the stronger scores 1 / (1 + 10^(-g / 400)); a draw is half a win. Only
// gaps mean anything, so the first player is fixed at 0.

const PER_NAT = 400 / Math.log(10); // Elo in a unit of the log of the odds

/** @typedef {{ white: string, black: string, score: number }} Result  score: White's, 0 to 1 */
/** @typedef {{ name: string, elo: number, margin: number, games: number, measured: boolean }} Rating */

/**
 * The ratings of `names`, given in about their order of strength. margin: 95% either way, against names[0].
 * A side that never dropped a point has no upper limit to its rating, so each neighbouring two in `names` get an
 * imaginary draw, which hardly counts beside real games. measured: false if only those draws hold the rating to
 * names[0]'s: it is then about as low as the results allow, and the margin means nothing.
 * @param {Result[]} results @param {string[]} names @returns {Rating[]}
 */
function eloRatings(results, names) {
	const n = names.length;
	const index = new Map(names.map((name, i) => [name, i]));
	const table = () => names.map(() => Array(n).fill(0));
	const points = table(), games = table(); // [a][b]: a's points against b, their games
	const add = (a, b, score, count) => {
		points[a][b] += score * count;
		points[b][a] += (1 - score) * count;
		games[a][b] += count;
		games[b][a] += count;
	};
	for (const { white, black, score } of results) {
		const a = index.get(white), b = index.get(black);
		if (a !== undefined && b !== undefined && a != b) { add(a, b, score, 1); }
	}
	// Who took points from whom, directly or through others: a rating is measured if that joins it to names[0] both ways
	const reach = points.map(row => row.map(p => p > 0));
	for (let k = 0; k < n; k++) {
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) { reach[i][j] ||= reach[i][k] && reach[k][j]; }
		}
	}
	const played = games.map(row => row.reduce((sum, count) => sum + count, 0));
	for (let i = 1; i < n; i++) { add(i - 1, i, 0.5, 1); }

	// Newton's method on the log likelihood, by the ratings after the first
	const r = Array(n).fill(0);
	/** @type {number[][]} */
	let covariance = [];
	for (let round = 0, change = 1; round < 200 && change > 1e-9; round++) {
		const slope = Array(n).fill(0);
		const info = table();
		for (let i = 0; i < n; i++) {
			for (let j = 0; j < n; j++) {
				const p = 1 / (1 + Math.exp(r[j] - r[i]));
				slope[i] += points[i][j] - games[i][j] * p;
				info[i][i] += games[i][j] * p * (1 - p);
				info[i][j] -= games[i][j] * p * (1 - p);
			}
		}
		covariance = inverse(info.slice(1).map(row => row.slice(1)));
		change = 0;
		for (let i = 1; i < n; i++) {
			const step = covariance[i - 1].reduce((sum, c, j) => sum + c * slope[j + 1], 0);
			r[i] += Math.max(-1, Math.min(1, step));
			change = Math.max(change, Math.abs(step));
		}
	}
	return names.map((name, i) => ({ name, elo: r[i] * PER_NAT, games: played[i],
		margin: i == 0 ? 0 : 1.96 * Math.sqrt(covariance[i - 1][i - 1]) * PER_NAT,
		measured: i == 0 || (reach[0][i] && reach[i][0]) }));
}

// The inverse of a positive definite matrix (Gauss-Jordan)
/** @param {number[][]} matrix */
function inverse(matrix) {
	const n = matrix.length;
	const rows = matrix.map((row, i) => [...row, ...row.map((_, j) => i == j ? 1 : 0)]);
	for (let k = 0; k < n; k++) {
		const pivot = rows[k][k];
		rows[k] = rows[k].map(x => x / pivot);
		for (let i = 0; i < n; i++) {
			const factor = rows[i][k];
			if (i != k) { rows[i] = rows[i].map((x, j) => x - factor * rows[k][j]); }
		}
	}
	return rows.map(row => row.slice(n));
}

export { eloRatings };
