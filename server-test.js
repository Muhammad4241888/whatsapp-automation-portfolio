// server-test.js
// Tests the webhook the way Meta would use it: batches of messages, repeats,
// old messages and fake (unsigned) requests. No internet, no real AI, no Google.
// Run it with:  node server-test.js

// Settings for the test (a temporary database, and made-up secrets)
process.env.DB_PATH = ":memory:";
process.env.APP_SECRET = "test-secret";
process.env.VERIFY_TOKEN = "test-verify";
process.env.PHONE_NUMBER_ID = "111";
process.env.WHATSAPP_TOKEN = "test-token";
process.env.PORT = "3999";
// The owner of the shop in this test. It is defined ONCE here and used everywhere below.
// It is deliberately a made-up number, so the test never depends on your real .env.
const OWNER = "923009999999";
process.env.OWNER_NUMBERS = OWNER;

const assert = require("assert");
const crypto = require("crypto");
const Module = require("module");

function pass(label) {
  console.log("PASS -", label);
}

// ---- Replace the bot's brain with a fake one that just echoes ----
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "./bot") {
    return {
      getReply: async (customer, text) => {
        // A text that starts with "slow" takes a while, like a real AI answer
        if (text && text.startsWith("slow")) await new Promise((resolve) => setTimeout(resolve, 400));
        return `echo: ${text}`;
      },
    };
  }
  if (request === "./sheets") {
    return {
      getSettings: async () => ({ metaFreeMessages: 1000, metaPriceUsd: 0.015, usdToPkr: 280, lowStockAlert: 3 }),
      getProducts: async () => [
        { name: "Watch", stock: 3 },
        { name: "Earbuds", stock: 0 },
        { name: "Bag", stock: 10 },
      ],
    };
  }
  return realLoad.call(this, request, ...rest);
};

// ---- Catch every message the server tries to send to WhatsApp ----
const realFetch = global.fetch;
const sent = [];
global.fetch = async (url, options) => {
  if (String(url).includes("graph.facebook.com")) {
    const body = JSON.parse(options.body);
    if (body.to === "923000000000") return { ok: false, text: async () => "outside the 24 hour window" };
    sent.push({ to: body.to, text: body.text.body });
    return { ok: true, text: async () => "" };
  }
  return realFetch(url, options);
};

require("./server"); // starts the real server on port 3999


// ---- Helpers ----
const nowSeconds = () => Math.floor(Date.now() / 1000);

function message(id, from, text, timestamp = nowSeconds()) {
  return { id, from, timestamp: String(timestamp), type: "text", text: { body: text } };
}

// Builds a webhook request the way Meta does, with a valid signature
async function postWebhook(messages, { sign = true } = {}) {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { messages } }] }] });
  const headers = { "Content-Type": "application/json" };
  if (sign) {
    headers["x-hub-signature-256"] =
      "sha256=" + crypto.createHmac("sha256", process.env.APP_SECRET).update(body).digest("hex");
  }
  const response = await realFetch("http://127.0.0.1:3999/webhook", { method: "POST", headers, body });
  await new Promise((resolve) => setTimeout(resolve, 300)); // let the server finish
  return response.status;
}


(async () => {
  await new Promise((resolve) => setTimeout(resolve, 300)); // let the server start

  // 1. Three quick messages from one customer in one batch: ONE reply
  let status = await postWebhook([
    message("m1", "9231", "watch chahiye"),
    message("m2", "9231", "brown color"),
    message("m3", "9231", "price kya hai?"),
  ]);
  assert.strictEqual(status, 200);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].text, "echo: watch chahiye\nbrown color\nprice kya hai?");
  pass("three quick messages from one customer get ONE combined reply (none are lost)");

  // 2. Two different customers in one batch: two replies
  sent.length = 0;
  await postWebhook([message("m4", "9232", "hi"), message("m5", "9233", "salam")]);
  assert.strictEqual(sent.length, 2);
  assert.deepStrictEqual(sent.map((s) => s.to).sort(), ["9232", "9233"]);
  pass("two customers in one batch each get their own reply");

  // 3. Meta sends the same message again: no second reply
  sent.length = 0;
  await postWebhook([message("m4", "9232", "hi")]);
  assert.strictEqual(sent.length, 0);
  pass("a message Meta re-sends is not answered twice");

  // 4. A very old message (a backlog): ignored
  sent.length = 0;
  await postWebhook([message("m6", "9234", "old message", nowSeconds() - 3600)]);
  assert.strictEqual(sent.length, 0);
  pass("a message that is an hour old is ignored");

  // 5. A request without a valid signature: rejected, nothing sent
  sent.length = 0;
  status = await postWebhook([message("m7", "9235", "fake")], { sign: false });
  assert.strictEqual(status, 403);
  assert.strictEqual(sent.length, 0);
  pass("a request that is not signed by Meta is rejected");

  // 6. Meta's other events (delivered/read) carry no messages: nothing happens
  sent.length = 0;
  const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "read" }] } }] }] });
  const signature = "sha256=" + crypto.createHmac("sha256", "test-secret").update(body).digest("hex");
  status = (
    await realFetch("http://127.0.0.1:3999/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-hub-signature-256": signature },
      body,
    })
  ).status;
  assert.strictEqual(status, 200);
  assert.strictEqual(sent.length, 0);
  pass("'delivered' and 'read' events are accepted and ignored");

  // The health page, used by uptime monitors
  const health = await realFetch("http://127.0.0.1:3999/health");
  assert.strictEqual(health.status, 200);
  assert.strictEqual(await health.text(), "ok");
  pass("the /health page answers 'ok' (for uptime monitoring)");

  // ---- Owner commands and pausing ----
  // 7. A customer who types /pause is just a customer: no command is run
  sent.length = 0;
  await postWebhook([message("o1", "9236", "/pause 9236")]);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].text, "echo: /pause 9236"); // answered like any customer
  pass("a customer typing /pause cannot control the bot (only the owner can)");

  // 8. The owner pauses a customer
  sent.length = 0;
  await postWebhook([message("o2", OWNER, "/pause 0300-1234567 6")]);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].to, OWNER);
  assert(sent[0].text.includes("paused for 923001234567 for 6 hours"));
  pass("the owner can pause a customer (the number is cleaned up: 0300... becomes 92300...)");

  // 9. The paused customer is not answered
  sent.length = 0;
  await postWebhook([message("o3", "923001234567", "hello? anyone there?")]);
  assert.strictEqual(sent.length, 0);
  pass("a paused customer gets no automatic reply");

  // 10. Other customers are not affected
  sent.length = 0;
  await postWebhook([message("o4", "9237", "price?")]);
  assert.strictEqual(sent.length, 1);
  pass("other customers are still answered");

  // 11. The owner resumes the customer
  sent.length = 0;
  await postWebhook([message("o5", OWNER, "/resume 923001234567")]);
  assert(sent[0].text.includes("answering 923001234567 again"));
  sent.length = 0;
  await postWebhook([message("o6", "923001234567", "hello again")]);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].text, "echo: hello again");
  pass("after /resume the customer is answered again");

  // 12. Statistics
  sent.length = 0;
  await postWebhook([message("o7", OWNER, "/stats")]);
  assert(sent[0].text.includes("This month:"));
  assert(sent[0].text.includes("Estimated Meta charge"));
  pass("/stats shows the message count and an estimated Meta charge");

  // 13. The owner can still test the bot like a customer
  sent.length = 0;
  await postWebhook([message("o8", OWNER, "watch price kya hai")]);
  assert.strictEqual(sent[0].text, "echo: watch price kya hai");
  pass("the owner's normal messages (without /) are answered like a customer's");

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---- The same message sent twice ----
  // 14. Two identical messages at the same moment: only ONE answer
  sent.length = 0;
  await Promise.all([
    postWebhook([message("d1", "9238", "slow hello")]),
    postWebhook([message("d2", "9238", "slow hello")]),
  ]);
  await wait(700);
  assert.strictEqual(sent.length, 1);
  pass("the same message sent twice at once gets ONE answer, not two");

  // 15. The same text again AFTER it was answered is a new message: answered again
  await postWebhook([message("d3", "9238", "slow hello")]);
  await wait(600);
  assert.strictEqual(sent.length, 2);
  pass("the same text sent later (after the answer) is a new message and is answered");

  // 16. A DIFFERENT message while the first is being answered is still answered
  sent.length = 0;
  await Promise.all([
    postWebhook([message("d4", "9240", "slow one")]),
    postWebhook([message("d5", "9240", "slow two")]),
  ]);
  await wait(700);
  assert.strictEqual(sent.length, 2);
  pass("a different message sent while another is being answered is not lost");

  // ---- Longer pauses ----
  const PAUSED = "923001230000";

  sent.length = 0;
  await postWebhook([message("p1", OWNER, `/pause ${PAUSED} 3d`)]);
  assert(sent[0].text.includes("for 3 days"), sent[0].text);
  pass("/pause 3d pauses for 3 days");

  sent.length = 0;
  await postWebhook([message("p2", OWNER, "/paused")]);
  assert(sent[0].text.includes(`${PAUSED} (about 3 days left)`), sent[0].text);
  pass("/paused shows how long is left, in days when it is long");

  sent.length = 0;
  await postWebhook([message("p3", OWNER, `/pause ${PAUSED} forever`)]);
  assert(sent[0].text.includes("until you send /resume"), sent[0].text);
  await postWebhook([message("p4", OWNER, "/paused")]);
  assert(sent[sent.length - 1].text.includes(`${PAUSED} (until you send /resume)`));
  pass("/pause forever lasts until the owner sends /resume");

  sent.length = 0;
  await postWebhook([message("p5", OWNER, `/pause ${PAUSED} 999d`)]);
  assert(sent[0].text.includes("for 30 days"), sent[0].text);
  pass("a pause longer than 30 days is capped at 30 days");

  sent.length = 0;
  await postWebhook([message("p6", OWNER, `/pause ${PAUSED} banana`)]);
  assert(sent[0].text.includes("did not understand the time"), sent[0].text);
  pass("a time that makes no sense is refused with an explanation");

  await postWebhook([message("p7", OWNER, `/resume ${PAUSED}`)]);

  // ---- /say ----
  sent.length = 0;
  await postWebhook([message("s1", OWNER, "/say 0300-1234567 Salam, your order ships tomorrow")]);
  const toCustomer = sent.find((s) => s.to === "923001234567");
  assert(toCustomer && toCustomer.text === "Salam, your order ships tomorrow", JSON.stringify(sent));
  assert(sent.some((s) => s.to === OWNER && s.text.startsWith("Sent to 923001234567")));
  pass("/say sends the owner's message to the customer from the bot's number, and confirms");

  sent.length = 0;
  await postWebhook([message("s2", "923001234567", "ok thanks")]);
  assert.strictEqual(sent.length, 0);
  pass("after /say the bot stays quiet for that customer, so it does not talk over the owner");

  sent.length = 0;
  await postWebhook([message("s3", OWNER, "/say 923000000000 hello")]);
  assert(sent[0].text.includes("Could not send"), sent[0].text);
  pass("if WhatsApp refuses (24-hour window closed), the owner is told the message was NOT sent");

  sent.length = 0;
  await postWebhook([message("s4", OWNER, "/say 923001234567")]);
  assert(sent[0].text.startsWith("Use it like this"), sent[0].text);
  pass("/say without a message explains how to use it");

  // ---- /stock ----
  sent.length = 0;
  await postWebhook([message("k1", OWNER, "/stock")]);
  assert(sent[0].text.includes("Watch: 3 (LOW)"), sent[0].text);
  assert(sent[0].text.includes("Earbuds: 0 (OUT)"));
  assert(sent[0].text.includes("Bag: 10") && !sent[0].text.includes("Bag: 10 ("));
  pass("/stock lists every product, marking LOW and OUT");

  sent.length = 0;
  await postWebhook([message("k2", "9241", "/say 923001234567 hello")]);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].to, "9241");
  pass("a customer typing /say gets a normal answer and cannot message anyone else");

  console.log("\nAll tests passed.");
  process.exit(0);
})().catch((error) => {
  console.error("TEST FAILED:", error.message);
  process.exit(1);
});
