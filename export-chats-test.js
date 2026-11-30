// export-chats-test.js
// Tests chat export using an isolated temporary database.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { exportChats } = require("./export-chats");

function pass(label) {
  console.log("PASS -", label);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "export-chats-test-"));

try {
  const dbPath = path.join(work, "test.db");
  const outDir = path.join(work, "exports");
  const fullNumbersDir = path.join(work, "full-numbers");

  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      at INTEGER NOT NULL
    );
  `);

  const insert = db.prepare(
    "INSERT INTO chat_messages (customer, role, text, at) VALUES (?, ?, ?, ?)"
  );

  const now = Date.now();

  insert.run("923001234", "user", "Hello", now);
  insert.run("923001234", "model", "Welcome!", now);
  insert.run("923009876", "user", "Price please", now);

  // This message is older than the requested seven-day period.
  insert.run("923001234", "user", "Old message", now - 8 * 24 * 60 * 60 * 1000);

  db.close();

  // 1. Export recent messages.
  const result = exportChats({
    dbPath,
    days: 7,
    outDir,
  });

  assert.strictEqual(result.customers, 2);
  assert.strictEqual(result.messages, 3);
  assert(fs.existsSync(result.file));
  pass("recent messages are exported with correct counts");

  const content = fs.readFileSync(result.file, "utf8");

  // 2. Phone numbers are masked by default.
  assert(content.includes("***1234"));
  assert(content.includes("***9876"));
  assert(!content.includes("923001234"));
  pass("customer phone numbers are masked by default");

  // 3. Customer and bot messages are labelled correctly.
  assert(content.includes("CUSTOMER: Hello"));
  assert(content.includes("BOT     : Welcome!"));
  assert(content.includes("CUSTOMER: Price please"));
  pass("customer and bot messages are labelled correctly");

  // 4. Old messages are excluded.
  assert(!content.includes("Old message"));
  pass("messages outside the requested period are excluded");

  // 5. Full numbers can be explicitly requested.
  const fullResult = exportChats({
    dbPath,
    days: 7,
    outDir: fullNumbersDir,
    maskNumbers: false,
  });

  const fullContent = fs.readFileSync(fullResult.file, "utf8");

  assert(fullContent.includes("923001234"));
  assert(fullContent.includes("923009876"));
  pass("full phone numbers appear only when explicitly requested");

} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

console.log("\nAll tests passed.");
