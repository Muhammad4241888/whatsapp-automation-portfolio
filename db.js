// db.js
// The bot's memory. Everything the bot must remember across restarts lives here
// in ONE file (bot.db), using SQLite, which is built into Node (no install needed).
//
// ALL database code is in this file on purpose. If you later move to a bigger
// database, this is the only file that has to change.
//
// Each client's copy of the bot has its own bot.db, so clients' data stays separate.
// Tip: copying the bot.db file is a complete backup.

const { DatabaseSync } = require("node:sqlite");

// Where the file lives. Tests use ":memory:" (a temporary database that vanishes).
const DB_PATH = process.env.DB_PATH || "bot.db";

// If the path has a folder in it (for example "data/danish.db"), create the folder first
if (DB_PATH !== ":memory:") {
  require("fs").mkdirSync(require("path").dirname(DB_PATH), { recursive: true });
}

const db = new DatabaseSync(DB_PATH);

// How long things are remembered
const HISTORY_HOURS = 12;        // after 12 quiet hours a chat counts as a NEW conversation
const MAX_HISTORY_MESSAGES = 20; // how many recent messages the AI sees
const NEGOTIATION_HOURS = 24;    // bargaining progress is forgotten after a day

const HOUR = 60 * 60 * 1000;


// ---------------------------------------------------------------
// Create the tables (only if they do not exist yet)
// ---------------------------------------------------------------
db.exec(`
  PRAGMA journal_mode = WAL;

  -- The conversation text, so the AI remembers what was said
  CREATE TABLE IF NOT EXISTS chat_messages (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    customer TEXT NOT NULL,
    role     TEXT NOT NULL,      -- 'user' (customer) or 'model' (the bot)
    text     TEXT NOT NULL,
    at       INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_customer ON chat_messages (customer, id);

  -- Where each customer is in bargaining for each product
  CREATE TABLE IF NOT EXISTS negotiations (
    key           TEXT PRIMARY KEY,   -- customer|product
    step          INTEGER NOT NULL,
    standing_price REAL NOT NULL,
    last_offer    REAL NOT NULL,
    deal_price    REAL,               -- empty until a deal is agreed
    updated_at    INTEGER NOT NULL
  );

  -- WhatsApp message IDs we already answered (Meta sometimes sends one twice)
  CREATE TABLE IF NOT EXISTS handled_messages (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  );

  -- "Did we already do this recently?" (duplicate orders, repeated alerts)
  CREATE TABLE IF NOT EXISTS recent_actions (
    key TEXT PRIMARY KEY,
    at  INTEGER NOT NULL
  );

  -- Customers the owner has taken over: the bot stays silent for them
  CREATE TABLE IF NOT EXISTS paused_customers (
    customer TEXT PRIMARY KEY,
    until    INTEGER NOT NULL      -- the bot starts answering again after this time
  );

  -- One line per WhatsApp message in or out. This lets us count messages
  -- later, to estimate each client's Meta bill. It stores NO message text.
  CREATE TABLE IF NOT EXISTS message_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    customer  TEXT NOT NULL,
    direction TEXT NOT NULL,       -- 'in' or 'out'
    at        INTEGER NOT NULL
  );
`);


// ---------------------------------------------------------------
// Chat history
// ---------------------------------------------------------------

// The recent messages of one customer, in the format the AI expects.
// Messages older than HISTORY_HOURS are ignored, so a customer who comes
// back the next day starts a fresh conversation (and gets greeted again).
function getHistory(customer) {
  const since = Date.now() - HISTORY_HOURS * HOUR;
  const rows = db
    .prepare("SELECT role, text FROM chat_messages WHERE customer = ? AND at > ? ORDER BY id DESC LIMIT ?")
    .all(customer, since, MAX_HISTORY_MESSAGES)
    .reverse(); // oldest first

  // The AI needs the history to start with the customer's message
  while (rows.length > 0 && rows[0].role !== "user") rows.shift();

  return rows.map((row) => ({ role: row.role, parts: [{ text: row.text }] }));
}

// Saves one question and its answer
function saveExchange(customer, userText, modelText) {
  const insert = db.prepare("INSERT INTO chat_messages (customer, role, text, at) VALUES (?, ?, ?, ?)");
  const now = Date.now();
  insert.run(customer, "user", String(userText), now);
  insert.run(customer, "model", String(modelText), now);
}


// ---------------------------------------------------------------
// Bargaining progress
// ---------------------------------------------------------------
function getNegotiation(key) {
  const since = Date.now() - NEGOTIATION_HOURS * HOUR;
  const row = db
    .prepare("SELECT step, standing_price, last_offer, deal_price FROM negotiations WHERE key = ? AND updated_at > ?")
    .get(key, since);

  if (!row) return null;
  return {
    step: row.step,
    standingPrice: row.standing_price,
    lastOffer: row.last_offer,
    dealPrice: row.deal_price, // null if no deal yet
  };
}

function saveNegotiation(key, state) {
  db.prepare(
    `INSERT INTO negotiations (key, step, standing_price, last_offer, deal_price, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       step = excluded.step,
       standing_price = excluded.standing_price,
       last_offer = excluded.last_offer,
       deal_price = excluded.deal_price,
       updated_at = excluded.updated_at`
  ).run(key, state.step, state.standingPrice, state.lastOffer, state.dealPrice ?? null, Date.now());
}

// Only for tests
function clearNegotiations() {
  db.exec("DELETE FROM negotiations");
}


// ---------------------------------------------------------------
// Duplicate protection
// ---------------------------------------------------------------

// Call this for every incoming message.
// Returns true if the message is NEW (go ahead and answer it),
// false if we have already seen this ID.
function markMessageHandled(messageId) {
  if (!messageId) return true; // no ID to check, so let it through
  const result = db
    .prepare("INSERT OR IGNORE INTO handled_messages (id, at) VALUES (?, ?)")
    .run(messageId, Date.now());
  return result.changes > 0;
}

// "Did this happen in the last windowMs milliseconds?"
function recentlyDone(key, windowMs) {
  const row = db.prepare("SELECT at FROM recent_actions WHERE key = ?").get(key);
  return Boolean(row && Date.now() - row.at < windowMs);
}

// "Remember that this just happened."
function markNow(key) {
  db.prepare(
    "INSERT INTO recent_actions (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at"
  ).run(key, Date.now());
}


// ---------------------------------------------------------------
// Message log (for counting messages later)
// ---------------------------------------------------------------
function logMessage(customer, direction) {
  db.prepare("INSERT INTO message_log (customer, direction, at) VALUES (?, ?, ?)").run(customer, direction, Date.now());
}

// How many messages in one direction since a given time (used by the counter)
function countMessages(direction, sinceMs) {
  return db
    .prepare("SELECT COUNT(*) AS total FROM message_log WHERE direction = ? AND at > ?")
    .get(direction, sinceMs).total;
}


// ---------------------------------------------------------------
// Pausing the bot for one customer (the owner has taken over the chat)
// ---------------------------------------------------------------

// The bot stays silent for this customer until the given time
function pauseCustomer(customer, untilMs) {
  db.prepare(
    "INSERT INTO paused_customers (customer, until) VALUES (?, ?) ON CONFLICT(customer) DO UPDATE SET until = excluded.until"
  ).run(customer, untilMs);
}

function resumeCustomer(customer) {
  const result = db.prepare("DELETE FROM paused_customers WHERE customer = ?").run(customer);
  return result.changes > 0; // false if the customer was not paused
}

function isPaused(customer) {
  const row = db.prepare("SELECT until FROM paused_customers WHERE customer = ?").get(customer);
  return Boolean(row && row.until > Date.now());
}

// Everyone who is paused right now
function listPaused() {
  return db
    .prepare("SELECT customer, until FROM paused_customers WHERE until > ? ORDER BY until")
    .all(Date.now());
}


// ---------------------------------------------------------------
// Cleanup: old data is deleted so the file stays small and customers'
// private messages are not kept forever.
// ---------------------------------------------------------------
function cleanup() {
  const now = Date.now();
  const days = (n) => now - n * 24 * HOUR;

  db.prepare("DELETE FROM chat_messages WHERE at < ?").run(days(30));
  db.prepare("DELETE FROM negotiations WHERE updated_at < ?").run(days(7));
  db.prepare("DELETE FROM handled_messages WHERE at < ?").run(days(7));
  db.prepare("DELETE FROM recent_actions WHERE at < ?").run(days(7));
  db.prepare("DELETE FROM message_log WHERE at < ?").run(days(400));
  db.prepare("DELETE FROM paused_customers WHERE until < ?").run(now);
}

cleanup();
setInterval(cleanup, 6 * HOUR).unref(); // repeat every 6 hours; .unref() lets the program exit normally

module.exports = {
  getHistory,
  saveExchange,
  getNegotiation,
  saveNegotiation,
  clearNegotiations,
  markMessageHandled,
  recentlyDone,
  markNow,
  logMessage,
  countMessages,
  pauseCustomer,
  resumeCustomer,
  isPaused,
  listPaused,
};
