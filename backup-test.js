// backup-test.js
// Checks that backups are complete, usable, and that old ones are removed.
// Run it with:  node backup-test.js

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { runBackup } = require("./backup");

function pass(label) {
  console.log("PASS -", label);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "backup-test-"));
const livePath = path.join(work, "bot.db");
const folder = path.join(work, "backups");

// A "live" database that is open (like the running bot) with some data in it
const live = new DatabaseSync(livePath);
live.exec("PRAGMA journal_mode = WAL; CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)");
live.prepare("INSERT INTO notes (text) VALUES (?)").run("order 1");
live.prepare("INSERT INTO notes (text) VALUES (?)").run("order 2");

// 1. A backup taken while the database is still open and in use
const { target } = runBackup(livePath, folder);
assert(fs.existsSync(target));
const copy = new DatabaseSync(target);
assert.strictEqual(copy.prepare("SELECT COUNT(*) AS n FROM notes").get().n, 2);
copy.close();
pass("a backup taken while the bot is running contains all the data and opens fine");

// 2. The live database keeps working and later changes are NOT in the old copy
live.prepare("INSERT INTO notes (text) VALUES (?)").run("order 3");
const again = new DatabaseSync(target);
assert.strictEqual(again.prepare("SELECT COUNT(*) AS n FROM notes").get().n, 2);
again.close();
pass("the backup is a snapshot: later orders are not in it, and the live database is unharmed");

// 3. Running it twice on the same day replaces that day's copy instead of failing
runBackup(livePath, folder);
const files = fs.readdirSync(folder);
assert.strictEqual(files.length, 1);
const latest = new DatabaseSync(path.join(folder, files[0]));
assert.strictEqual(latest.prepare("SELECT COUNT(*) AS n FROM notes").get().n, 3);
latest.close();
pass("running it twice in one day replaces that day's copy with the newer one");

// 4. Old copies are deleted, recent ones and unrelated files are kept
const old = path.join(folder, "bot-2020-01-01.db");
const unrelated = path.join(folder, "notes-from-me.txt");
fs.writeFileSync(old, "old");
fs.writeFileSync(unrelated, "keep me");
const longAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
fs.utimesSync(old, longAgo, longAgo);
fs.utimesSync(unrelated, longAgo, longAgo);

const result = runBackup(livePath, folder, 14);
assert.strictEqual(result.deleted, 1);
assert(!fs.existsSync(old));
assert(fs.existsSync(unrelated));
assert(fs.existsSync(result.target));
pass("copies older than 14 days are deleted; today's copy and files that are not backups are untouched");

live.close();
fs.rmSync(work, { recursive: true, force: true });
console.log("\nAll tests passed.");
