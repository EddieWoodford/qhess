"use strict";

// The shape of the arrows over the board (board-view.js draws them, style.css 7.9 styles them).
// tools/arrow-tuner.html has a copy of what is between the two marks, as it also opens straight from the disk, where
// a page can't import modules: tests/node/arrow-path.test.js checks that they are the same.

// ---- shared with tools/arrow-tuner.html ----
// The head styles: points [back from the tip, across], in half head widths. filled: closed, for the CSS to fill
const ARROW_HEADS = {
	open: { points: [[1.7, 1], [0, 0], [1.7, -1]], filled: false },
	triangle: { points: [[1.7, 1], [0, 0], [1.7, -1]], filled: true },
	barbed: { points: [[2.2, 1], [0, 0], [2.2, -1], [1.5, 0]], filled: true },
	diamond: { points: [[1.3, 0.8], [0, 0], [1.3, -0.8], [2.6, 0]], filled: true },
	dot: { points: Array.from({ length: 32 }, (_, i) => i * Math.PI / 16)
		.map(t => [0.75 - 0.75 * Math.cos(t), 0.75 * Math.sin(t)]), filled: true },
	bar: { points: [[0, 1], [0, -1]], filled: false },
};

// An arrow from square `from` to square `to` (each [r, c]) as SVG path data in square units: the line from the tail
// to the tip, then the head.
// look: { head, width, depth }: a head style, the line's width in squares (the head grows with it), and how far into
// both squares the arrow starts and ends: 0 at their edge, 1 at their centre. Without a look: an open head, from
// centre to centre, or with toEdge to the edge of `to`, so that several arrows to one square don't overlap there
/** @param {{ head: string, width: number, depth: number } | null} [look] */
function arrowPath(from, to, toEdge = false, look = null) {
	const [x0, y0] = [from[1] + 0.5, from[0] + 0.5];
	const [dx, dy] = [to[1] - from[1], to[0] - from[0]];
	const distance = Math.hypot(dx, dy);
	const [ux, uy] = [dx / distance, dy / distance];           // along the arrow; across it is (-uy, ux)
	const toSide = 0.5 / Math.max(Math.abs(ux), Math.abs(uy)); // from a square's centre to its edge, along the arrow
	const start = look ? toSide * (1 - look.depth) : 0.12;
	const end = distance - (look ? toSide * (1 - look.depth) : toEdge ? toSide : 0);
	const { points, filled } = ARROW_HEADS[look?.head ?? "open"];
	// Half the head's width, less on an arrow too short for it
	const size = Math.min(look ? 0.07 + 1.5 * look.width : 0.13, (end - start) / Math.max(1, ...points.map(p => p[0])));
	const at = (along, across) => (x0 + ux * along - uy * across).toFixed(3) + " " + (y0 + uy * along + ux * across).toFixed(3);
	return "M" + at(start, 0) + " L" + at(end, 0)
		+ " M" + points.map(([back, across]) => at(end - back * size, across * size)).join(" L") + (filled ? " Z" : "");
}
// ---- end of shared ----

export { ARROW_HEADS, arrowPath };
