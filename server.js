// server.js
// The front door of the bot. It receives WhatsApp messages from Meta,
// asks the bot's brain (bot.js) what to reply, and sends the reply back.

// Load the secret values from the .env file into process.env
require("dotenv").config();

// Checks that the settings in .env are all there, and says clearly what is missing.
// (A server that starts with a missing setting fails later, in a confusing way.)
function checkSettings() {
  const required = ["VERIFY_TOKEN", "WHATSAPP_TOKEN", "PHONE_NUMBER_ID", "SHEET_ID", "GEMINI_API_KEY"];
  const missing = required.filter((name) => !process.env[name]);

  if (!require("fs").existsSync(require("path").join(__dirname, "google-key.json"))) {
    missing.push("google-key.json (the file)");
  }

  if (missing.length > 0) {
    console.error("The bot cannot start. These settings are missing: " + missing.join(", "));
    process.exit(1);
  }

  // Not needed to start, but a real shop should have them
  if (!process.env.OWNER_NUMBERS) {
    console.warn("WARNING: OWNER_NUMBERS is not set, so nobody can use the /pause and /stats commands.");
  }
  const hasAlertChannel =
    (process.env.EMAIL_USER && process.env.EMAIL_APP_PASSWORD && process.env.EMAIL_TO) || process.env.NTFY_TOPIC;
  if (!hasAlertChannel) {
    console.warn("WARNING: no alert channel is set up (email or ntfy), so the owner will not be told about orders.");
  }
}

// Only when the bot is started directly with "node server.js" (the tests load this
// file in another way and skip the check)
if (require.main === module) {
  checkSettings();
}

const express = require("express");
const crypto = require("crypto"); // used to check that requests really come from Meta
const { getReply } = require("./bot"); // the bot's brain (see bot.js)
const db = require("./db");            // the bot's memory (see db.js)
const { isOwner, handleOwnerCommand } = require("./owner"); // commands like /pause and /stats
const { notifyOwner } = require("./notify");                 // alerts to the owner
const app = express();

// This lets Express read JSON bodies (Meta sends messages as JSON).
// "verify" saves the raw, unparsed body. Meta's signature is calculated
// on those exact bytes, so we need them to check it.
app.use(
  express.json({
    verify: (req, res, buffer) => {
      req.rawBody = buffer;
    },
  })
);

// Values we read from the .env file
const VERIFY_TOKEN = process.env.VERIFY_TOKEN;       // a password YOU invent
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;   // access token from Meta
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID; // ID of the bot's number
const PORT = process.env.PORT || 3000;

// Meta can deliver old messages late (for example after your server or tunnel
// was down). Messages older than this are ignored.
// Can be changed with MAX_MESSAGE_AGE_MINUTES in .env (for example 60 while testing
// on an unreliable connection, so late messages are not thrown away).
const MAX_MESSAGE_AGE_MINUTES = Number(process.env.MAX_MESSAGE_AGE_MINUTES) || 10;

// The current time in Pakistan, like 14:32:05, to put in front of log lines.
// Without times, it is impossible to tell whether a message arrived late.
function timeNow() {
  return new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi" });
}

// The App Secret from Meta (App settings > Basic). Meta uses it to "sign"
// every request it sends, which proves the request is really from Meta.
const APP_SECRET = process.env.APP_SECRET;
if (!APP_SECRET) {
  console.warn("WARNING: APP_SECRET is not set, so webhook requests are NOT verified.");
}

// Rate limit: one customer can send at most this many messages per minute.
// It protects your AI quota from someone spamming the bot.
// (Kept in memory on purpose: it only matters for the last minute.)
const MAX_MESSAGES_PER_MINUTE = 8;
const recentMessageTimes = new Map(); // customer number -> list of recent times

function isRateLimited(customerNumber) {
  const now = Date.now();
  const times = (recentMessageTimes.get(customerNumber) || []).filter((t) => now - t < 60000);
  times.push(now);
  recentMessageTimes.set(customerNumber, times);
  return times.length > MAX_MESSAGES_PER_MINUTE;
}


// Which customers we are answering RIGHT NOW, and what they asked.
// If the same text arrives again before we finish, it is a double tap, so we ignore it.
const inFlight = new Map(); // customer number -> the text we are answering

// A simple "are you alive?" page. A monitoring service can open it every few
// minutes and email you if the bot is down. It shows nothing private.
app.get("/health", (req, res) => {
  res.status(200).send("ok");
});


// ---------------------------------------------------------------
// PART 1: Webhook verification (GET)
// When you register your webhook URL in the Meta dashboard,
// Meta sends one GET request to check that the URL is really yours.
// We prove it by comparing the token and sending back their "challenge".
// ---------------------------------------------------------------
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    console.log("Webhook verified by Meta");
    res.status(200).send(challenge); // send the challenge back as-is
  } else {
    res.sendStatus(403); // wrong token: reject
  }
});


// ---------------------------------------------------------------
// PART 2: Receiving messages (POST)
// Every time a customer messages the bot, Meta sends a POST here.
// ---------------------------------------------------------------
app.post("/webhook", async (req, res) => {
  // Check the signature: only requests signed by Meta are accepted.
  // Anyone else who finds your URL gets rejected here.
  if (APP_SECRET) {
    const received = req.get("x-hub-signature-256") || "";
    const expected =
      "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(req.rawBody || "").digest("hex");

    const isValid =
      received.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));

    if (!isValid) {
      console.warn(`[${timeNow()}] Rejected a webhook request with a missing or wrong signature (check APP_SECRET)`);
      return res.sendStatus(403);
    }
  }

  // Only a short note: the body holds customers' private messages,
  // so we do not print all of it.
  console.log(`[${timeNow()}] Webhook hit`);

  // Reply to Meta immediately with "OK".
  // If we are slow, Meta thinks we failed and sends the same message again.
  res.sendStatus(200);

  try {
    // Meta can put SEVERAL messages in one request (even from several
    // customers). We collect all of them, not just the first one.
    const incoming = [];
    for (const entry of req.body.entry || []) {
      for (const change of entry.changes || []) {
        for (const message of change.value?.messages || []) {
          incoming.push(message);
        }
      }
    }

    // Meta also sends other events (like "message delivered").
    // If there is no message in this request, there is nothing to do.
    if (incoming.length === 0) return;

    // Keep only NEW and RECENT messages, grouped by customer
    const byCustomer = new Map(); // customer number -> their messages, in order
    for (const message of incoming) {
      // Skip a message we already answered (Meta sometimes sends it twice).
      // The list of answered messages is saved in the database.
      if (!db.markMessageHandled(message.id)) {
        console.log(`[${timeNow()}] Ignoring duplicate message`, message.id);
        continue;
      }

      // Skip a message that is too old (a backlog delivered late)
      const ageMinutes = (Date.now() / 1000 - Number(message.timestamp)) / 60;
      if (ageMinutes > MAX_MESSAGE_AGE_MINUTES) {
        console.log(`[${timeNow()}] Ignoring old message (${Math.round(ageMinutes)} minutes old). Raise MAX_MESSAGE_AGE_MINUTES in .env to answer late messages.`);
        continue;
      }

      if (!byCustomer.has(message.from)) byCustomer.set(message.from, []);
      byCustomer.get(message.from).push(message);
    }

    // Answer each customer ONCE, even if they sent several messages quickly
    for (const [customerNumber, messages] of byCustomer) {
      try {
        // Join the texts of the messages that have text.
        // If none has text (a photo or voice note), customerText stays empty.
        const customerText =
          messages
            .map((message) => message.text?.body)
            .filter(Boolean)
            .join("\n") || undefined;

        // Too many messages in a minute: ignore
        // (The owner is never rate-limited: several commands in a row are normal.)
        if (!isOwner(customerNumber) && isRateLimited(customerNumber)) {
          console.log(`Rate limit: ignoring messages from ${customerNumber}`);
          continue;
        }

        messages.forEach(() => db.logMessage(customerNumber, "in")); // for counting later
        // How long ago the customer sent it. A big number means Meta delivered it LATE
        // (the problem is between Meta and the bot, not in the bot itself).
        const delaySeconds = Math.round(Date.now() / 1000 - Number(messages[0].timestamp));
        console.log(`[${timeNow()}] Message from ${customerNumber} (reached the bot ${delaySeconds}s after it was sent): ${customerText}`);

        // A message from the owner that starts with "/" is a command, not a question
        if (isOwner(customerNumber) && customerText && customerText.trim().startsWith("/")) {
          const answer = await handleOwnerCommand(customerText, { sendMessage: sendWhatsAppMessage });
          await sendWhatsAppMessage(customerNumber, answer);
          continue;
        }

        // The owner has taken over this customer: the bot stays silent,
        // but the owner is told, so no message is missed.
        if (db.isPaused(customerNumber)) {
          console.log(`Paused chat: not answering ${customerNumber}`);

          // At most one alert every 10 minutes per customer
          const pingKey = `pausedping|${customerNumber}`;
          if (!db.recentlyDone(pingKey, 10 * 60 * 1000)) {
            db.markNow(pingKey);
            await notifyOwner(
              `NEW MESSAGE IN A PAUSED CHAT\n\n` +
                `Customer: https://wa.me/${customerNumber}\n` +
                `Message: ${customerText || "(not a text message)"}\n\n` +
                `The bot did not answer. To let it answer again, send the bot: /resume ${customerNumber}`
            );
          }
          continue;
        }

        // The customer sent the SAME text again before we finished answering the first
        // (a double tap, or impatience). Ignore the repeat, so they do not get two answers.
        // (If they send the same text again AFTER our answer, it counts as a new message.)
        const sameTextKey = (customerText || "").trim().toLowerCase().replace(/\s+/g, " ");
        if (sameTextKey && inFlight.get(customerNumber) === sameTextKey) {
          console.log(`[${timeNow()}] Ignoring a repeat of the same message from ${customerNumber} (still answering the first)`);
          continue;
        }
        if (sameTextKey) inFlight.set(customerNumber, sameTextKey);

        try {
          // Ask the bot's brain what to reply, then send it
          const reply = await getReply(customerNumber, customerText);
          await sendWhatsAppMessage(customerNumber, reply);
        } finally {
          if (inFlight.get(customerNumber) === sameTextKey) inFlight.delete(customerNumber);
        }
      } catch (error) {
        // A problem with one customer must not stop the others
        console.error(`Error handling messages from ${customerNumber}:`, error);
      }
    }
  } catch (error) {
    console.error("Error handling the webhook:", error);
  }
});


// ---------------------------------------------------------------
// PART 3: Sending a message
// We call Meta's API and ask it to deliver a text to the customer.
// ---------------------------------------------------------------
async function sendWhatsAppMessage(to, text) {
  const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${WHATSAPP_TOKEN}`, // proves we are allowed to send
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to,
      type: "text",
      text: { body: text },
    }),
  });

  if (response.ok) {
    db.logMessage(to, "out"); // counted, because Meta may charge per message sent
    return true;
  }

  // If Meta rejects the message, print why (very useful for debugging)
  const errorDetails = await response.text();
  console.error("Failed to send message:", errorDetails);
  return false;
}


// A last safety net: if some background task fails without being caught,
// write it in the log instead of stopping the whole bot.
process.on("unhandledRejection", (reason) => {
  console.error("An unexpected problem happened (the bot keeps running):", reason);
});

app.listen(PORT, () => {
  console.log(`Bot server running on port ${PORT}`);
});
