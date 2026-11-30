// export-chats.js
// Turns the bot's saved conversations into one readable text file, so you can
// read what real customers said and how the bot answered, and improve it.
//
//   node export-chats.js              the last 7 days
//   node export-chats.js 3            the last 3 days
//   node export-chats.js 7 --full-numbers   show the whole phone numbers (by default only the last 4 digits)
//   In Docker:  docker compose exec -T bot node export-chats.js 7
//
// The file contains customers' private messages. Keep it to yourself, and delete it when you are done.
// (The bot itself deletes chat text after 30 days.)

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const HOUR = 60 * 60 * 1000;
const PAKISTAN_OFFSET = 5 * HOUR;

// 1731234567890 -> "2026-11-10 14:32" (Pakistan time)
function formatTime(milliseconds) {
  return new Date(milliseconds + PAKISTAN_OFFSET).toISOString().replace("T", " ").slice(0, 16);
}

// Returns { file, customers, messages }
function exportChats({ dbPath, days = 7, outDir, maskNumbers = true }) {
  fs.mkdirSync(outDir, { recursive: true });

  // Read the saved messages (a read does not disturb the running bot)
  let rows = [];
  const db = new DatabaseSync(dbPath);
  try {
    rows = db
      .prepare("SELECT customer, role, text, at FROM chat_messages WHERE at > ? ORDER BY customer, id")
      .all(Date.now() - days * 24 * HOUR);
  } catch (error) {
    rows = []; // no messages table yet: the bot has not had any chats
  } finally {
    db.close();
  }

  // Group the messages by customer
  const byCustomer = new Map();
  for (const row of rows) {
    if (!byCustomer.has(row.customer)) byCustomer.set(row.customer, []);
    byCustomer.get(row.customer).push(row);
  }

  const lines = [
    `CHATS OF THE LAST ${days} DAY(S), exported ${formatTime(Date.now())} (Pakistan time)`,
    `${byCustomer.size} conversation(s), ${rows.length} message(s)`,
    "This file holds customers' private messages. Keep it to yourself and delete it when you are done.",
  ];

  if (byCustomer.size === 0) lines.push("", "No conversations in this period.");

  let number = 0;
  for (const [customer, messages] of byCustomer) {
    number++;
    const label = maskNumbers ? `***${customer.slice(-4)}` : customer;
    lines.push("", "=".repeat(70), `CONVERSATION ${number}  (customer ${label})`, "=".repeat(70));
    for (const message of messages) {
      const who = message.role === "user" ? "CUSTOMER" : "BOT     ";
      lines.push(`[${formatTime(message.at)}] ${who}: ${message.text}`);
    }
  }

  const file = path.join(outDir, `chats-${new Date(Date.now() + PAKISTAN_OFFSET).toISOString().slice(0, 10)}.txt`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return { file, customers: byCustomer.size, messages: rows.length };
}

module.exports = { exportChats };

// Started directly with "node export-chats.js"
if (require.main === module) {
  const args = process.argv.slice(2);
  const days = Number(args.find((arg) => /^\d+$/.test(arg))) || 7;

  const dbPath = process.env.DB_PATH || "bot.db";
  const outDir = path.join(path.dirname(dbPath), "exports");

  const { file, customers, messages } = exportChats({
    dbPath,
    days,
    outDir,
    maskNumbers: !args.includes("--full-numbers"),
  });
  console.log(`Saved ${messages} message(s) from ${customers} conversation(s) to ${file}`);
}
