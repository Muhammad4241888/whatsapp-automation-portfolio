// doctor.js
// Checks that everything the bot needs is set up correctly, and says exactly
// how to fix what is not. Run it before you deploy, after any change to the
// settings, and for every new client.
//
//   node doctor.js                                   checks everything (read-only)
//   node doctor.js --url https://YOUR-ADDRESS        also checks that the public address reaches the bot
//   node doctor.js --send-test                       also sends a test alert (email / ntfy)
//   node doctor.js --write-test "Watch"              also takes 1 item of that product out of stock and
//                                                    puts it back, to prove writing to the sheet works
//
// Nothing here changes your data, except --write-test, which changes one stock number
// and changes it back right away.

const fs = require("fs");
const path = require("path");

const GRAPH = "https://graph.facebook.com/v21.0";

const REQUIRED_SETTINGS = ["VERIFY_TOKEN", "WHATSAPP_TOKEN", "PHONE_NUMBER_ID", "SHEET_ID", "GEMINI_API_KEY"];

const NEEDED_PACKAGES = ["express", "dotenv", "google-spreadsheet", "google-auth-library", "@google/genai", "nodemailer"];

// The column titles the Orders tab must have (they are matched exactly)
const ORDER_TITLES = [
  "OrderID", "Date", "WhatsApp", "Name", "Phone", "Address", "Product",
  "Option", "Quantity", "UnitPrice", "DeliveryFee", "Total", "Status",
];


async function runDoctor(options = {}) {
  const env = options.env || process.env;
  const fetchFn = options.fetch || globalThis.fetch;
  const load = options.load || require; // how files and packages are loaded (tests replace this)
  const folder = options.folder || __dirname;
  const nodeVersion = options.nodeVersion || process.versions.node;

  const results = [];

  // Writes one result line, for example:  FAIL  Meta token: ...  and the fix underneath
  function record(status, name, detail = "", fix = "") {
    results.push({ status, name, detail, fix });
    if (options.silent) return;
    console.log(`${status}  ${name}${detail ? ": " + detail : ""}`);
    if (fix) console.log(`      how to fix: ${fix}`);
  }

  // Runs one check. If the check itself crashes, that is reported as a failure.
  async function check(name, work) {
    try {
      await work();
    } catch (error) {
      record("FAIL", name, error.message);
    }
  }

  // Is this error just "I could not reach the internet / that server"?
  const NETWORK_HINT = "Cannot reach the server. Check your internet connection (on the university network, try your phone's hotspot) and run the doctor again";
  const isNetworkError = (error) =>
    /fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network/i.test(String((error && (error.message || error.cause)) || ""));

  // Asks Meta's API something, with the bot's token
  async function graph(pathAndQuery) {
    const response = await fetchFn(`${GRAPH}/${pathAndQuery}`, {
      headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}` },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const metaError = body.error || {};
      const error = new Error(metaError.message || `HTTP ${response.status}`);
      error.code = metaError.code;
      throw error;
    }
    return body;
  }


  // Finds the WhatsApp account that holds your phone number, without you having to look for its ID.
  // 1) ask Meta which WhatsApp accounts this token can reach  2) pick the one that lists your number.
  async function findAccountId() {
    const token = encodeURIComponent(env.WHATSAPP_TOKEN);
    const info = await graph(`debug_token?input_token=${token}&access_token=${token}`);
    const scopes = (info.data && info.data.granular_scopes) || [];

    const candidates = new Set();
    for (const entry of scopes) {
      if (/^whatsapp_business_/.test(entry.scope || "")) {
        (entry.target_ids || []).forEach((id) => candidates.add(String(id)));
      }
    }

    for (const id of candidates) {
      try {
        const list = await graph(`${id}/phone_numbers?fields=id`);
        if ((list.data || []).some((number) => String(number.id) === String(env.PHONE_NUMBER_ID))) return id;
      } catch (error) {
        // not an account we can read: try the next one
      }
    }
    return null;
  }


  // ---- 1. Node.js version ----
  await check("Node.js version", async () => {
    const [major, minor] = nodeVersion.split(".").map(Number);
    if (major > 22 || (major === 22 && minor >= 5)) {
      record("PASS", "Node.js version", `v${nodeVersion}`);
    } else {
      record("FAIL", "Node.js version", `v${nodeVersion} is too old`,
        "Install Node.js 22 or newer (the bot's memory uses a feature built into Node 22.5+)");
    }
  });

  // ---- 2. The project files ----
  await check("package.json", async () => {
    const packageFile = path.join(folder, "package.json");
    if (!fs.existsSync(packageFile)) {
      record("FAIL", "package.json", "not found in this folder",
        "Run this from the project folder. Docker needs package.json to build the box");
      return;
    }
    const packageJson = JSON.parse(fs.readFileSync(packageFile, "utf8"));
    const listed = Object.keys(packageJson.dependencies || {});
    const missing = NEEDED_PACKAGES.filter((name) => !listed.includes(name));
    if (missing.length > 0) {
      record("FAIL", "package.json", `these packages are not listed: ${missing.join(", ")}`,
        `Run: npm install ${missing.join(" ")}`);
    } else {
      record("PASS", "package.json", "all the packages the bot needs are listed");
    }
    if (!fs.existsSync(path.join(folder, "package-lock.json"))) {
      record("WARN", "package-lock.json", "not found", "Run: npm install (it creates the file, and Docker builds use it)");
    }
  });

  // ---- 3. The Google robot key ----
  await check("google-key.json", async () => {
    const keyFile = path.join(folder, "google-key.json");
    if (!fs.existsSync(keyFile)) {
      record("FAIL", "google-key.json", "not found next to server.js",
        "Put the robot's key file here and name it exactly google-key.json (Windows may hide a double .json)");
      return;
    }
    const key = JSON.parse(fs.readFileSync(keyFile, "utf8"));
    if (!key.client_email || !key.private_key) {
      record("FAIL", "google-key.json", "the file does not look like a service-account key",
        "Download a new JSON key: Google Cloud, IAM & Admin, Service Accounts, your account, Keys");
      return;
    }
    record("PASS", "google-key.json", `robot account ${key.client_email} (the sheet must be shared with this address as Editor)`);
  });

  // ---- 4. The settings in .env ----
  await check("Settings in .env", async () => {
    const missing = REQUIRED_SETTINGS.filter((name) => !env[name]);
    if (missing.length > 0) {
      record("FAIL", "Settings in .env", `missing: ${missing.join(", ")}`, "Fill them in .env (see .env.example)");
    } else {
      record("PASS", "Settings in .env", "all the required settings are filled in");
    }

    if (!env.APP_SECRET) {
      record("WARN", "APP_SECRET", "not set, so the bot does not verify that requests come from Meta",
        "Meta app, App settings, Basic, App secret");
    } else if (!/^[0-9a-f]{32}$/i.test(env.APP_SECRET)) {
      record("WARN", "APP_SECRET", "does not look like a Meta app secret (normally 32 letters and digits)",
        "Copy it again from App settings, Basic. Use the app that owns your number");
    }
    if (!env.OWNER_NUMBERS) {
      record("WARN", "OWNER_NUMBERS", "not set, so nobody can use /pause, /say, /stock and /stats",
        "Add your WhatsApp number with the country code, no plus sign");
    }
  });

  // ---- 5. Meta: the token, the number, the display name ----
  if (env.WHATSAPP_TOKEN && env.PHONE_NUMBER_ID) {
    await check("Meta token and number", async () => {
      try {
        const number = await graph(`${env.PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,name_status`);
        record("PASS", "Meta token and number",
          `${number.display_phone_number}, display name "${number.verified_name}", name status ${number.name_status}`);
      } catch (error) {
        if (error.code === 190) {
          record("FAIL", "Meta token", error.message,
            "The token is invalid or has expired. Make a never-expiring one: Business settings, System users, bot, Generate token. Put it in WHATSAPP_TOKEN");
        } else if (error.code === 100 || error.code === 10 || error.code === 200) {
          record("FAIL", "Meta number", error.message,
            "PHONE_NUMBER_ID is wrong, or the bot user has no access to that WhatsApp account (Business settings, System users, bot, Add assets)");
        } else if (isNetworkError(error)) {
          record("FAIL", "Meta token and number", "could not reach Meta", NETWORK_HINT);
        } else {
          record("FAIL", "Meta token and number", error.message);
        }
        return;
      }

      // Is the number connected? (an extra detail, so a problem here is only a warning)
      try {
        const extra = await graph(`${env.PHONE_NUMBER_ID}?fields=status,quality_rating`);
        if (extra.status && extra.status !== "CONNECTED") {
          record("WARN", "Number status", `${extra.status} (it should be CONNECTED)`, "Look at the number in WhatsApp Manager");
        }
      } catch (error) {
        // not important enough to report
      }
    });

    // ---- 6. Is the app subscribed to the account that holds the number? ----
    // The account ID can be given in .env (WABA_ID). If it is not, the doctor finds it itself.
    await check("Webhook subscription", async () => {
      let accountId = env.WABA_ID;
      let foundAutomatically = false;

      if (!accountId) {
        try {
          accountId = await findAccountId();
          foundAutomatically = Boolean(accountId);
        } catch (error) {
          accountId = null;
        }
      }

      if (!accountId) {
        record("WARN", "Webhook subscription", "not checked, because the WhatsApp account ID could not be found",
          "Add WABA_ID to .env (the WhatsApp Business Account ID). A missing subscription makes the bot receive nothing");
        return;
      }

      let subscribed;
      try {
        subscribed = await graph(`${accountId}/subscribed_apps`);
      } catch (error) {
        if (error.code === 200 || error.code === 100) {
          record("FAIL", "Webhook subscription", `Meta did not accept ${accountId} as a WhatsApp account ID (${error.message})`,
            "Remove WABA_ID from .env so the doctor can find the right one itself, or copy the WhatsApp Business Account ID again");
          return;
        }
        throw error;
      }

      const apps = subscribed.data || [];
      if (apps.length === 0) {
        record("FAIL", "Webhook subscription", "NO app is subscribed to this WhatsApp account, so Meta sends the bot nothing",
          `PowerShell: Invoke-RestMethod -Method Post -Uri "https://graph.facebook.com/v21.0/${accountId}/subscribed_apps" -Headers @{Authorization="Bearer YOUR_TOKEN"}`);
      } else {
        const names = apps.map((app) => (app.whatsapp_business_api_data && app.whatsapp_business_api_data.name) || app.name || "an app");
        record("PASS", "Webhook subscription",
          `subscribed: ${names.join(", ")}` + (foundAutomatically ? ` (WhatsApp account ID ${accountId}, found automatically)` : ""));
      }
    });
  }

  // ---- 7. The AI key and model ----
  if (env.GEMINI_API_KEY) {
    await check("Gemini (the AI)", async () => {
      const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      try {
        const { GoogleGenAI } = load("@google/genai");
        const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
        const answer = await ai.models.generateContent({ model, contents: "Reply with the single word: ok" });
        record("PASS", "Gemini (the AI)", `${model} answered "${String(answer.text || "").trim().slice(0, 20)}"`);
      } catch (error) {
        const text = String(error.message || error);
        if (isNetworkError(error)) {
          record("FAIL", "Gemini (the AI)", "could not reach Google", NETWORK_HINT);
        } else if (error.status === 503 || error.status === 429 || /503|UNAVAILABLE|429|quota/i.test(text)) {
          record("WARN", "Gemini (the AI)", `${model} is busy or the free limit is reached right now`,
            "Try again later. The bot falls back to simple keyword replies when this happens");
        } else if (error.status === 404 || /NOT_FOUND|no longer available/i.test(text)) {
          record("FAIL", "Gemini (the AI)", `the model ${model} is not available`,
            "Change GEMINI_MODEL in .env to a current model name (see the model list in Google AI Studio)");
        } else {
          record("FAIL", "Gemini (the AI)", text.slice(0, 160), "Check GEMINI_API_KEY (make a new key in Google AI Studio)");
        }
      }
    });
  }

  // ---- 8. The Google Sheet ----
  if (env.SHEET_ID && fs.existsSync(path.join(folder, "google-key.json"))) {
    await check("Google Sheet", async () => {
      const sheets = load("./sheets");
      const { mapColumns } = load("./columns");

      let info;
      try {
        info = await sheets.inspectSpreadsheet();
      } catch (error) {
        if (isNetworkError(error)) {
          record("FAIL", "Google Sheet", "could not reach Google", NETWORK_HINT);
        } else {
          record("FAIL", "Google Sheet", error.message.slice(0, 160),
            "Check SHEET_ID, that the sheet is shared with the robot's email as Editor, and that google-key.json is the real, complete key file");
        }
        return;
      }
      record("PASS", "Google Sheet", `opened "${info.title}" (tabs: ${info.tabs.join(", ")})`);

      // The products tab (the first tab)
      const { columns } = mapColumns(info.productsHeaders || []);
      const missingEssential = ["name", "price"].filter((field) => !columns[field]);
      if (missingEssential.length > 0) {
        record("FAIL", "Products tab", `the first tab ("${info.productsTab}") has no column for: ${missingEssential.join(", ")}`,
          "Row 1 needs the titles Name and Price (see the template)");
      } else {
        const missingOptional = ["floorPrice", "stock", "deliveryFee", "deliveryDays", "options", "description", "keywords"].filter((field) => !columns[field]);
        if (missingOptional.length > 0) {
          record("WARN", "Products tab", `no column found for: ${missingOptional.join(", ")}`,
            "Use the template's exact titles. Missing columns use safe defaults (for example no discount, or free delivery)");
        } else {
          record("PASS", "Products tab", "all the expected columns are there");
        }
      }

      // The orders tab
      if (info.ordersHeaders === null) {
        record("FAIL", "Orders tab", 'there is no tab named exactly "Orders"', 'Add a tab called Orders (capital O) with the order titles in row 1');
      } else {
        const missing = ORDER_TITLES.filter((title) => !info.ordersHeaders.includes(title));
        if (missing.length > 0) {
          record("FAIL", "Orders tab", `row 1 is missing these titles: ${missing.join(", ")}`,
            "Orders are saved by matching these titles exactly. Copy them from the template");
        } else {
          record("PASS", "Orders tab", "all the order titles are there");
        }
      }

      // The settings tab
      if (!info.hasSettingsTab) {
        record("WARN", "Settings tab", "there is no tab named Settings, so the defaults are used",
          "Add a Settings tab (Key and Value columns) with at least ShopName");
      } else {
        const settings = await sheets.getSettings();
        if (settings.shopName === "our shop") {
          record("WARN", "Settings tab", "ShopName is not set, so the bot calls the shop \"our shop\"", "Add a ShopName row");
        } else {
          record("PASS", "Settings tab", `shop name "${settings.shopName}"`);
        }
      }

      // The products as the bot reads them
      const products = await sheets.getProducts();
      if (products.length === 0) {
        record("FAIL", "Products read", "the bot reads 0 products", "Check the Products tab: every product needs a name and a price");
      } else {
        const noDiscount = products.filter((p) => p.floorPrice >= p.price).length;
        const outOfStock = products.filter((p) => p.stock === 0).length;
        const notes = [];
        if (noDiscount > 0) notes.push(`${noDiscount} with no floor price (no discounts)`);
        if (outOfStock > 0) notes.push(`${outOfStock} out of stock`);
        record("PASS", "Products read", `${products.length} products${notes.length ? " (" + notes.join(", ") + ")" : ""}`);
      }
    });
  }

  // ---- 9. Alerts ----
  await check("Owner alerts", async () => {
    const hasEmail = env.EMAIL_USER && env.EMAIL_APP_PASSWORD && env.EMAIL_TO;
    const hasNtfy = Boolean(env.NTFY_TOPIC);
    if (!hasEmail && !hasNtfy) {
      record("WARN", "Owner alerts", "no alert channel is set up, so the owner is not told about orders",
        "Fill in the EMAIL_ settings and/or NTFY_TOPIC in .env");
      return;
    }
    record("PASS", "Owner alerts", [hasEmail ? "email" : null, hasNtfy ? "ntfy" : null].filter(Boolean).join(" and ") + " set up");

    if (options.sendTest) {
      const { notifyOwner } = load("./notify");
      await notifyOwner("TEST ALERT\n\nSent by doctor.js. If you can read this, alerts work.");
      record("PASS", "Test alert", "sent. Check your email and the ntfy app (errors, if any, are printed above)");
    }
  });

  // ---- 10. Does the public address reach the bot? ----
  if (options.url) {
    await check("Public address", async () => {
      const base = options.url.replace(/\/+$/, "");

      const health = await fetchFn(`${base}/health`);
      const healthText = (await health.text()).trim();
      if (healthText !== "ok") {
        record("FAIL", "Public address", `${base}/health did not answer "ok"`,
          "Is the bot running (node server.js or docker compose ps)? Is the tunnel or server address correct?");
        return;
      }

      const handshake = await fetchFn(
        `${base}/webhook?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.VERIFY_TOKEN || "")}&hub.challenge=12345`
      );
      const handshakeText = (await handshake.text()).trim();
      if (handshakeText !== "12345") {
        record("FAIL", "Public address", "the bot is reachable, but it rejected the verify token",
          "The verify token in .env must be the same one you typed in Meta's webhook settings");
      } else {
        record("PASS", "Public address", `${base} reaches the bot, and the verify token matches. Callback URL for Meta: ${base}/webhook`);
      }
    });
  }

  // ---- 11. A live test of changing the stock ----
  if (options.writeTest) {
    await check("Stock write test", async () => {
      const sheets = load("./sheets");
      const taken = await sheets.reserveStock(options.writeTest, 1);
      if (!taken.ok) {
        record("FAIL", "Stock write test", `could not take 1 "${options.writeTest}" out of stock (${taken.reason})`,
          taken.reason === "product_not_found"
            ? "Check the product name, exactly as it is in the Name column"
            : "The robot needs Editor access, and the product needs a numeric Stock value");
        return;
      }
      try {
        const back = await sheets.releaseStock(options.writeTest, 1);
        if (!back.ok) throw new Error(back.reason);
        record("PASS", "Stock write test", `stock went ${taken.before} -> ${taken.after} -> ${back.after}. Writing to the sheet works`);
      } catch (error) {
        record("FAIL", "Stock write test", `stock is now ONE LOWER than before (${taken.after})`,
          `Correct the Stock number of "${options.writeTest}" by hand. Reason: ${error.message}`);
      }
    });
  }

  // ---- The summary ----
  const failed = results.filter((r) => r.status === "FAIL").length;
  const warned = results.filter((r) => r.status === "WARN").length;
  const passed = results.filter((r) => r.status === "PASS").length;

  if (!options.silent) {
    console.log(`\n${passed} passed, ${warned} warning(s), ${failed} FAILED.`);
    console.log(failed > 0 ? "Fix the FAIL lines above before you deploy." : "Nothing is blocking you.");
  }
  return { results, failed, warned, passed };
}

module.exports = { runDoctor };

// Started directly with "node doctor.js"
if (require.main === module) {
  require("dotenv").config();

  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };

  runDoctor({
    url: valueOf("--url"),
    writeTest: valueOf("--write-test"),
    sendTest: args.includes("--send-test"),
  })
    .then((summary) => process.exit(summary.failed > 0 ? 1 : 0))
    .catch((error) => {
      console.error("The doctor itself crashed:", error);
      process.exit(2);
    });
}