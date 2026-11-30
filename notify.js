// notify.js
// Sends alerts to your brother (and you) by EMAIL and by NTFY push notification.
// Each channel is optional: it is used only if its settings exist in .env.
// An alert must NEVER break the bot, so every error here is caught and logged.

require("dotenv").config();
const nodemailer = require("nodemailer");

// ---- Settings from .env ----
const EMAIL_USER = process.env.EMAIL_USER;                   // Gmail that SENDS the alerts
const EMAIL_APP_PASSWORD = process.env.EMAIL_APP_PASSWORD;   // Google "app password"
const EMAIL_TO = (process.env.EMAIL_TO || "")                // who RECEIVES them (commas)
  .split(",")
  .map((address) => address.trim())
  .filter((address) => address !== "");

const NTFY_TOPIC = process.env.NTFY_TOPIC;                   // the secret topic name
const NTFY_SERVER = process.env.NTFY_SERVER || "https://ntfy.sh";
const NTFY_FULL_DETAILS = process.env.NTFY_FULL_DETAILS === "true";

const emailReady = Boolean(EMAIL_USER && EMAIL_APP_PASSWORD && EMAIL_TO.length > 0);
const ntfyReady = Boolean(NTFY_TOPIC);

// The "mail truck". The timeouts stop a slow connection from freezing the bot.
const transporter = emailReady
  ? nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: EMAIL_USER, pass: EMAIL_APP_PASSWORD },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    })
  : null;


async function sendEmail(title, text) {
  await transporter.sendMail({
    from: `"Shop Bot" <${EMAIL_USER}>`,
    to: EMAIL_TO.join(", "),
    subject: `[Shop Bot] ${title}`,
    text: text,
  });
}


async function sendNtfy(title, text) {
  // ntfy.sh is a public server, so by default it only carries a short "ping".
  // The customer's name, phone and address stay in the email.
  // If email is not set up, ntfy is the only channel, so it carries everything.
  const body = NTFY_FULL_DETAILS || !emailReady ? text : `${title}\nFull details are in your email.`;

  const response = await fetch(`${NTFY_SERVER}/${NTFY_TOPIC}`, {
    method: "POST",
    headers: { Title: title, Priority: "high" },
    body: body,
    signal: AbortSignal.timeout(8000), // give up after 8 seconds
  });

  if (!response.ok) {
    throw new Error(`ntfy answered with status ${response.status}`);
  }
}


// The function the rest of the bot calls. The first line of the text
// becomes the email subject and the notification title.
async function notifyOwner(text) {
  if (!emailReady && !ntfyReady) {
    console.warn("No alert channel is set up. Alert not sent:\n" + text);
    return;
  }

  // Headers must be plain ASCII, so strip anything else from the title
  const title = text.split("\n")[0].replace(/[^\x20-\x7E]/g, "").trim() || "Shop Bot alert";

  // Try both channels at the same time. One failing does not stop the other.
  const jobs = [];
  if (emailReady) jobs.push({ channel: "email", promise: sendEmail(title, text) });
  if (ntfyReady) jobs.push({ channel: "ntfy", promise: sendNtfy(title, text) });

  const results = await Promise.allSettled(jobs.map((job) => job.promise));

  let failures = 0;
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failures++;
      console.error(`Alert by ${jobs[index].channel} failed:`, result.reason?.message || result.reason);
    }
  });

  // If EVERY channel failed, at least print the alert so it is not lost
  if (failures === jobs.length) {
    console.warn("All alert channels failed. The alert was:\n" + text);
  }
}

module.exports = { notifyOwner };
