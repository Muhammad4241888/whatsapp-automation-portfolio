// db-test.js
// Checks that the bot's memory really survives a restart.
// Run it with:  node db-test.js
// Every line should say PASS.

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

function pass(label) {
  console.log("PASS -", label);
}

// A temporary database file, deleted at the end
const dbFile = path.join(os.tmpdir(), `bot-test-${Date.now()}.db`);

// Runs a small piece of code as a SEPARATE program, like a server restart.
// Each run starts with nothing in memory and can only use what is in the file.
function runAsNewProcess(code) {
  const output = execFileSync(process.execPath, ["--no-warnings", "-e", code], {
    cwd: __dirname,
    env: { ...process.env, DB_PATH: dbFile },
  });
  return output.toString().trim();
}


// ---- Run 1: save some memory, then "shut down" ----
runAsNewProcess(`
  const db = require("./db");
  db.saveExchange("923001", "watch kitne ka hai?", "Rs 2500 ka hai");
  db.saveNegotiation("923001|watch", { step: 2, standingPrice: 2130, lastOffer: 1500, dealPrice: null });
  db.markMessageHandled("wamid.AAA");
  db.markNow("order|923001|watch");
`);

// ---- Run 2: a brand new program. Is the memory still there? ----
const result = JSON.parse(
  runAsNewProcess(`
  const db = require("./db");
  console.log(JSON.stringify({
    history: db.getHistory("923001"),
    negotiation: db.getNegotiation("923001|watch"),
    secondTimeSameMessage: db.markMessageHandled("wamid.AAA"),
    newMessage: db.markMessageHandled("wamid.BBB"),
    orderRecent: db.recentlyDone("order|923001|watch", 600000),
  }));
`)
);

assert.strictEqual(result.history.length, 2);
assert.strictEqual(result.history[0].role, "user");
assert.strictEqual(result.history[1].parts[0].text, "Rs 2500 ka hai");
pass("chat history survives a restart");

assert.strictEqual(result.negotiation.step, 2);
assert.strictEqual(result.negotiation.standingPrice, 2130);
assert.strictEqual(result.negotiation.dealPrice, null);
pass("bargaining progress survives a restart");

assert.strictEqual(result.secondTimeSameMessage, false);
assert.strictEqual(result.newMessage, true);
pass("a message answered before the restart is still recognised as a duplicate");

assert.strictEqual(result.orderRecent, true);
pass("the duplicate-order timer survives a restart");


// ---- Time-based rules, checked inside one program with a temporary database ----
const timeResult = JSON.parse(
  execFileSync(
    process.execPath,
    [
      "--no-warnings",
      "-e",
      `
  const db = require("./db");
  const { DatabaseSync } = require("node:sqlite");
  // open the same file a second time to age some rows on purpose
  const raw = new DatabaseSync(process.env.DB_PATH);
  const old = Date.now() - 13 * 3600 * 1000; // 13 hours ago
  raw.prepare("INSERT INTO chat_messages (customer, role, text, at) VALUES (?,?,?,?)").run("oldcustomer", "user", "hi", old);
  raw.prepare("INSERT INTO chat_messages (customer, role, text, at) VALUES (?,?,?,?)").run("oldcustomer", "model", "hello", old);
  // 30 messages, to check that only the last 20 are used
  for (let i = 0; i < 15; i++) {
    db.saveExchange("chatty", "question " + i, "answer " + i);
  }
  const chatty = db.getHistory("chatty");
  console.log(JSON.stringify({
    oldHistory: db.getHistory("oldcustomer").length,
    chattyLength: chatty.length,
    chattyFirstRole: chatty[0].role,
    chattyLast: chatty[chatty.length - 1].parts[0].text,
  }));
`,
    ],
    { cwd: __dirname, env: { ...process.env, DB_PATH: dbFile } }
  ).toString()
);

assert.strictEqual(timeResult.oldHistory, 0);
pass("a chat that was quiet for 13 hours starts fresh (so the greeting happens again)");

assert.strictEqual(timeResult.chattyLength, 20);
assert.strictEqual(timeResult.chattyFirstRole, "user");
assert.strictEqual(timeResult.chattyLast, "answer 14");
pass("only the last 20 messages are given to the AI, starting with the customer's");


// ---- Clean up ----
for (const suffix of ["", "-wal", "-shm"]) {
  try { fs.unlinkSync(dbFile + suffix); } catch (error) { /* file may not exist */ }
}

console.log("\nAll tests passed.");
