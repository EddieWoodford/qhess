// server/names.js: made-up names, and which names a player may choose

import { test } from "node:test";
import assert from "node:assert/strict";
import { ADJECTIVES, ANIMALS, MAX_LENGTH, checkName, nameKey } from "../../server/names.js";

test("every made-up name is one a player could choose", () => {
	for (const a of ADJECTIVES) {
		for (const b of ANIMALS) {
			const name = a + " " + b + " 42";
			assert.equal(checkName(name).name, name, name);
			assert.ok(name.length <= MAX_LENGTH, name);
		}
	}
});

test("names are tidied, and the unusable refused", () => {
	assert.equal(checkName("  Quiet   Queen ").name, "Quiet Queen");
	for (const ok of ["Zoë", "O'Neil 3", "名無しさん", "Scunthorpe", "Cassandra", "Dickens", "Class Act"]) { assert.equal(checkName(ok).name, ok, ok); }
	for (const bad of [null, 7, "", "ab", "x".repeat(21), "<b>me</b>", "a\u202Eb c", "- - -", "Computer", "Deleted player", "A D M I N", "sh1t head", "a dick"]) {
		assert.ok(checkName(bad).error, String(bad));
	}
});

test("names that only look different are the same name", () => {
	for (const same of ["brave otter 42", "Brave-Otter 42", "BRAVEOTTER42", "Ｂrave Otter 42"]) { assert.equal(nameKey(same), nameKey("Brave Otter 42")); }
	assert.notEqual(nameKey("Brave Otter 42"), nameKey("Brave Otter 43"));
});
