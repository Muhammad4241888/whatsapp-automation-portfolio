// owner-test.js
// Checks how the owner's pause times are understood.
// Run it with:  node owner-test.js

process.env.DB_PATH = ":memory:";

const assert = require("assert");
const Module = require("module");

// owner.js needs the sheet code; a stand-in is enough for these checks
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "./sheets") return { getSettings: async () => ({}), getProducts: async () => [] };
  return realLoad.call(this, request, ...rest);
};

const { parseDuration, describeDuration, normalizeNumber } = require("./owner");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function pass(label) {
  console.log("PASS -", label);
}

assert.strictEqual(parseDuration(""), 24 * HOUR);
assert.strictEqual(parseDuration(undefined), 24 * HOUR);
pass("no time given means 24 hours");

assert.strictEqual(parseDuration("12"), 12 * HOUR);
assert.strictEqual(parseDuration("12h"), 12 * HOUR);
assert.strictEqual(parseDuration("12 hours"), 12 * HOUR);
assert.strictEqual(parseDuration("36H"), 36 * HOUR);
pass("12, 12h, 12 hours and 36H are all read as hours");

assert.strictEqual(parseDuration("3d"), 3 * DAY);
assert.strictEqual(parseDuration("3 days"), 3 * DAY);
assert.strictEqual(parseDuration("1.5d"), 36 * HOUR);
pass("3d, 3 days and 1.5d are read as days");

assert.strictEqual(parseDuration("999d"), 30 * DAY);
assert.strictEqual(parseDuration("800"), 30 * DAY); // 800 hours is about 33 days
assert.strictEqual(parseDuration("500"), 500 * HOUR); // 500 hours is about 21 days: allowed
pass("anything longer than 30 days is cut to 30 days");

assert.strictEqual(parseDuration("0.2h"), HOUR);
pass("a very short pause is raised to 1 hour");

assert(parseDuration("forever") > 400 * DAY);
assert(parseDuration("FOREVER") > 400 * DAY);
pass("'forever' means about 10 years, until /resume");

for (const bad of ["banana", "0", "0d", "-5", "3x", "d3", "12h30m"]) {
  assert.strictEqual(parseDuration(bad), null, bad);
}
pass("things that make no sense (banana, 0, -5, 3x, 12h30m) are refused");

assert.strictEqual(describeDuration(5 * HOUR), "5 hours");
assert.strictEqual(describeDuration(47 * HOUR), "47 hours");
assert.strictEqual(describeDuration(72 * HOUR), "3 days");
assert.strictEqual(describeDuration(parseDuration("forever")), "until you send /resume");
pass("times are described in hours up to 47 hours, then in days");

assert.strictEqual(normalizeNumber("0300-1234567"), "923001234567");
assert.strictEqual(normalizeNumber("+92 300 1234567"), "923001234567");
assert.strictEqual(normalizeNumber("923001234567"), "923001234567");
pass("phone numbers are cleaned up in every common format");

console.log("\nAll tests passed.");
