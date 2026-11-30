// owner.js
// Lets the shop owner control the bot by sending it a WhatsApp message that
// starts with "/". Only numbers listed in OWNER_NUMBERS (in .env) can do this.
// Anyone else who types "/pause" is just a normal customer.
//
// Commands:
//   /help                         list the commands
//   /pause 923001234567 [time]    the bot stops answering that customer.
//                                 time: 12 or 12h (hours), 3d (days), forever. Default 24 hours, maximum 30 days.
//   /resume 923001234567          the bot answers that customer again ("/resume all" for everyone)
//   /paused                       who is paused right now
//   /say 923001234567 your text   send a message to a customer from the bot's number
//                                 (and the bot stays quiet for that customer for 2 hours)
//   /stock                        how many of each product are left
//   /stats                        messages today and this month, plus an estimated Meta bill

const db = require("./db");
const { getSettings, getProducts } = require("./sheets");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PAKISTAN_OFFSET = 5 * HOUR; // Pakistan time is 5 hours ahead of UTC

const DEFAULT_PAUSE_MS = 24 * HOUR;
const MAX_PAUSE_MS = 30 * DAY;      // the longest normal pause
const FOREVER_MS = 3650 * DAY;      // "forever" means about 10 years (until you send /resume)
const SAY_PAUSE_MS = 2 * HOUR;      // after /say, the bot stays quiet this long


// Turns "0300-1234567", "+92 300 1234567" or "923001234567" into "923001234567"
function normalizeNumber(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.startsWith("0") && digits.length === 11) return "92" + digits.slice(1);
  return digits;
}

// The owner numbers from .env, e.g. OWNER_NUMBERS=923001234567,923111234567
const OWNER_NUMBERS = (process.env.OWNER_NUMBERS || "")
  .split(",")
  .map(normalizeNumber)
  .filter((number) => number !== "");

function isOwner(number) {
  return OWNER_NUMBERS.includes(normalizeNumber(number));
}


// Turns what the owner typed into milliseconds:
//   ""        -> 24 hours       "12" or "12h" -> 12 hours
//   "3d"      -> 3 days         "forever"     -> about 10 years
// Returns null if it cannot be understood. A normal pause is at least 1 hour
// and at most 30 days.
function parseDuration(text) {
  const word = String(text || "").trim().toLowerCase().replace(/\s+/g, "");
  if (word === "") return DEFAULT_PAUSE_MS;
  if (word === "forever") return FOREVER_MS;

  const match = word.match(/^(\d+(?:\.\d+)?)(h|hr|hrs|hour|hours|d|day|days)?$/);
  if (!match) return null;

  const amount = Number(match[1]);
  const isDays = (match[2] || "h").startsWith("d");
  const milliseconds = amount * (isDays ? DAY : HOUR);
  if (!(milliseconds > 0)) return null;

  return Math.min(Math.max(milliseconds, HOUR), MAX_PAUSE_MS);
}

// Turns milliseconds into words for the owner: "5 hours", "3 days", "until you send /resume"
function describeDuration(milliseconds) {
  if (milliseconds > 400 * DAY) return "until you send /resume";
  if (milliseconds >= 48 * HOUR) return `${Math.round(milliseconds / DAY)} days`;
  return `${Math.max(1, Math.round(milliseconds / HOUR))} hours`;
}


// "Today" and "this month" are counted in Pakistan time, whatever the server's clock says
function startOfTodayPakistan() {
  const now = new Date(Date.now() + PAKISTAN_OFFSET); // its UTC fields now show Pakistan time
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - PAKISTAN_OFFSET;
}

function startOfMonthPakistan() {
  const now = new Date(Date.now() + PAKISTAN_OFFSET);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - PAKISTAN_OFFSET;
}


const HELP_TEXT =
  "Owner commands:\n" +
  "/pause 923001234567 [time] - the bot stops answering that customer. Time: 12 or 12h (hours), 3d (days), forever. Default 24h, maximum 30 days.\n" +
  "/resume 923001234567 - the bot answers them again (/resume all for everyone)\n" +
  "/paused - who is paused now\n" +
  "/say 923001234567 your message - send a message to a customer from this number (the bot then stays quiet for them for 2 hours)\n" +
  "/stock - how many of each product are left\n" +
  "/stats - messages and estimated Meta cost";


// Runs one command and returns the text to send back to the owner.
// `helpers.sendMessage(to, text)` is given by server.js. It sends a WhatsApp message
// and returns true or false.
async function handleOwnerCommand(text, helpers = {}) {
  const parts = text.trim().split(/\s+/);
  const command = parts[0].toLowerCase();

  if (command === "/help") {
    return HELP_TEXT;
  }

  if (command === "/pause") {
    const customer = normalizeNumber(parts[1]);
    if (customer.length < 10) {
      return "Please give the customer's number, for example:\n/pause 923001234567\n/pause 923001234567 3d\n/pause 923001234567 forever";
    }

    const duration = parseDuration(parts.slice(2).join(""));
    if (duration === null) {
      return "I did not understand the time. Use hours (12 or 12h), days (3d) or the word forever. For example:\n/pause 923001234567 3d";
    }

    db.pauseCustomer(customer, Date.now() + duration);
    return duration > 400 * DAY
      ? `The bot is paused for ${customer} until you send /resume ${customer}.`
      : `The bot is paused for ${customer} for ${describeDuration(duration)}. Send /resume ${customer} to turn it back on sooner.`;
  }

  if (command === "/resume") {
    if ((parts[1] || "").toLowerCase() === "all") {
      const paused = db.listPaused();
      paused.forEach((entry) => db.resumeCustomer(entry.customer));
      return `The bot is answering everyone again (${paused.length} chat(s) were paused).`;
    }

    const customer = normalizeNumber(parts[1]);
    if (customer.length < 10) return "Please give the customer's number, for example:\n/resume 923001234567";
    return db.resumeCustomer(customer)
      ? `The bot is answering ${customer} again.`
      : `${customer} was not paused.`;
  }

  if (command === "/paused") {
    const paused = db.listPaused();
    if (paused.length === 0) return "No chats are paused.";

    return (
      "Paused chats:\n" +
      paused
        .map((entry) => {
          const left = entry.until - Date.now();
          return left > 400 * DAY
            ? `${entry.customer} (until you send /resume)`
            : `${entry.customer} (about ${describeDuration(left)} left)`;
        })
        .join("\n")
    );
  }

  if (command === "/say") {
    // "/say 923001234567 Salam, your order ships tomorrow"
    const match = text.trim().match(/^\/say\s+(\S+)\s+([\s\S]+)$/i);
    const customer = match ? normalizeNumber(match[1]) : "";
    const message = match ? match[2].trim() : "";

    if (customer.length < 10 || message === "") {
      return "Use it like this:\n/say 923001234567 Salam, your order will ship tomorrow";
    }
    if (message.length > 1000) return "That message is too long (the limit is 1000 characters).";
    if (!helpers.sendMessage) return "Sending messages is not available right now.";

    let sent = false;
    try {
      sent = await helpers.sendMessage(customer, message);
    } catch (error) {
      sent = false;
    }

    if (!sent) {
      return (
        `Could not send the message to ${customer}. WhatsApp only lets the bot message a customer ` +
        `within 24 hours of their last message to this number.`
      );
    }

    // The owner is now talking to this customer, so the bot stays quiet for a while
    // (but a longer pause that is already set is never shortened).
    const existing = db.listPaused().find((entry) => entry.customer === customer);
    if (!existing || existing.until < Date.now() + SAY_PAUSE_MS) {
      db.pauseCustomer(customer, Date.now() + SAY_PAUSE_MS);
    }
    return `Sent to ${customer}. The bot stays quiet for them for 2 hours (send /resume ${customer} to undo).`;
  }

  if (command === "/stock") {
    const products = await getProducts();
    if (products.length === 0) return "I could not read the product list.";
    const settings = await getSettings();

    return (
      "Stock:\n" +
      products
        .slice(0, 40)
        .map((product) => {
          const note = product.stock === 0 ? " (OUT)" : product.stock <= settings.lowStockAlert ? " (LOW)" : "";
          return `${product.name}: ${product.stock}${note}`;
        })
        .join("\n")
    );
  }

  if (command === "/stats") {
    const settings = await getSettings();
    const today = startOfTodayPakistan();
    const month = startOfMonthPakistan();

    const sentMonth = db.countMessages("out", month);

    // Estimate only: messages beyond the free ones, at the price per message.
    // The real bill comes from Meta and depends on your country and Meta's current rules.
    const chargedMessages = Math.max(0, sentMonth - settings.metaFreeMessages);
    const costUsd = chargedMessages * settings.metaPriceUsd;
    const costRs = Math.round(costUsd * settings.usdToPkr);

    return (
      `Today: ${db.countMessages("in", today)} received, ${db.countMessages("out", today)} sent\n` +
      `This month: ${db.countMessages("in", month)} received, ${sentMonth} sent\n` +
      `Estimated Meta charge this month so far: about Rs ${costRs} ($${costUsd.toFixed(2)}), ` +
      `after ${settings.metaFreeMessages} free messages. This is only an estimate, so check Meta's pricing for your country.\n` +
      `Paused chats: ${db.listPaused().length}`
    );
  }

  return "I did not understand that command.\n\n" + HELP_TEXT;
}

module.exports = { isOwner, handleOwnerCommand, normalizeNumber, parseDuration, describeDuration };
