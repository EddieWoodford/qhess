// Players' names: a new player gets a made-up one ("Brave Otter 42"), and can change it.

const ADJECTIVES = [
	"Brave", "Bright", "Calm", "Clever", "Cosmic", "Curious", "Daring", "Eager", "Fancy", "Gentle", "Golden", "Happy",
	"Hidden", "Jolly", "Keen", "Lucky", "Merry", "Mighty", "Nimble", "Noble", "Patient", "Playful", "Proud", "Quick",
	"Quiet", "Secret", "Silver", "Sly", "Sunny", "Swift", "Tricky", "Velvet", "Wandering", "Wild", "Wise", "Witty",
];
const ANIMALS = [
	"Badger", "Bear", "Camel", "Cat", "Crane", "Crow", "Dingo", "Dolphin", "Eagle", "Falcon", "Ferret", "Fox", "Gecko",
	"Hare", "Hawk", "Heron", "Ibis", "Jackal", "Koala", "Lemur", "Lion", "Llama", "Lynx", "Magpie", "Moose", "Otter",
	"Owl", "Panda", "Penguin", "Quokka", "Raven", "Robin", "Seal", "Tiger", "Turtle", "Walrus", "Wombat", "Zebra",
];

const MIN_LENGTH = 3;
const MAX_LENGTH = 20;

// Words nobody may be called: those that would pass for something else (compared with the whole name) ...
const RESERVED = ["computer", "deletedplayer", "guest", "admin", "administrator", "moderator", "qhess", "opponent", "you", "system"];
// ... and rude ones: anywhere in the name where no ordinary word has them, else only as a word of their own.
// (A basic filter: it stops the obvious, not the determined.)
const RUDE_ANYWHERE = ["fuck", "shit", "nigger", "nigga", "faggot", "bitch", "whore", "bastard", "asshole",
	"arsehole", "hitler"];
const RUDE_WORDS = ["cunt", "wank", "wanker", "fag", "rape", "rapist", "nazi", "cock", "dick", "slut", "twat", "piss", "tits", "coon", "spic", "kike",
	"chink", "retard", "paki", "arse", "ass", "porn"];
/** @type {Record<string, string>} */
const LOOKALIKES = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" };

/** @param {() => number} [random] */
function randomName(random = Math.random) {
	const pick = (/** @type {string[]} */ list) => list[Math.floor(random() * list.length)];
	return pick(ADJECTIVES) + " " + pick(ANIMALS) + " " + (10 + Math.floor(random() * 90));
}

// What makes two names the same: "Brave Otter", "brave-otter" and "BraveOtter" are one name
/** @param {string} name */
function nameKey(name) {
	return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

// A name as typed: { name } tidied, or { error } saying what is wrong with it
/** @param {unknown} text @returns {{ name: string, error?: undefined } | { name?: undefined, error: string }} */
function checkName(text) {
	if (typeof text != "string" || text.length > 200) { return { error: "That isn't a name" }; }
	const name = text.normalize("NFKC").trim().replace(/\s+/g, " ");
	const length = [...name].length;
	if (length < MIN_LENGTH || length > MAX_LENGTH) {
		return { error: "A name has " + MIN_LENGTH + " to " + MAX_LENGTH + " characters" };
	}
	if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '_-]*$/u.test(name) || nameKey(name).length < MIN_LENGTH) {
		return { error: "Use letters, numbers and spaces" };
	}
	const plain = (/** @type {string} */ s) => s.toLowerCase().replace(/[013457]/g, d => LOOKALIKES[d]);
	const whole = plain(nameKey(name));
	const words = name.split(/[ '_-]/).map(plain);
	if (RESERVED.includes(nameKey(name)) || RUDE_ANYWHERE.some(w => whole.includes(w)) || [...words, whole].some(w => RUDE_WORDS.includes(w))) {
		return { error: "Please choose another name" };
	}
	return { name };
}

export { randomName, nameKey, checkName, ADJECTIVES, ANIMALS, MAX_LENGTH };
