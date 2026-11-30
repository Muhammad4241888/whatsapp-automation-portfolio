// doctor-test.js
// Tests the doctor: that it passes a healthy setup, and that it catches every
// kind of mistake we hit while building this project, with the right advice.
// Everything is simulated (Meta, Google, Gemini), so nothing real is touched.
// Run it with:  node doctor-test.js

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { runDoctor } = require("./doctor");

function pass(label) {
  console.log("PASS -", label);
}

// ---- A temporary project folder with the files the doctor looks for ----
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "doctor-test-"));
const PACKAGES = ["express", "dotenv", "google-spreadsheet", "google-auth-library", "@google/genai", "nodemailer"];
fs.writeFileSync(
  path.join(folder, "package.json"),
  JSON.stringify({ dependencies: Object.fromEntries(PACKAGES.map((name) => [name, "1.0.0"])) })
);
fs.writeFileSync(path.join(folder, "package-lock.json"), "{}");
fs.writeFileSync(path.join(folder, "google-key.json"), JSON.stringify({ client_email: "robot@test.iam", private_key: "k" }));

const ORDER_TITLES = ["OrderID", "Date", "WhatsApp", "Name", "Phone", "Address", "Product", "Option", "Quantity", "UnitPrice", "DeliveryFee", "Total", "Status"];
const PRODUCT_TITLES = ["Name", "Keywords", "Price", "FloorPrice", "Options", "Stock", "DeliveryDays", "DeliveryFee", "Description"];

// ---- The simulated world (each test can change parts of it) ----
const goodEnv = {
  VERIFY_TOKEN: "v", WHATSAPP_TOKEN: "t", PHONE_NUMBER_ID: "111", SHEET_ID: "s", GEMINI_API_KEY: "g",
  WABA_ID: "222", APP_SECRET: "0123456789abcdef0123456789abcdef", OWNER_NUMBERS: "923001234567", NTFY_TOPIC: "topic",
};

const reply = (body, ok = true, status = 200) => ({
  ok,
  status,
  json: async () => body,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});

function makeFetch(behavior = {}) {
  return async (url) => {
    url = String(url);
    if (url.includes("hub.challenge")) return behavior.handshake || reply("12345");
    if (url.includes("/health")) return behavior.health || reply("ok");
    if (url.includes("subscribed_apps")) return behavior.subscribed || reply({ data: [{ whatsapp_business_api_data: { name: "My App" } }] });
    if (url.includes("fields=status")) return reply({ status: "CONNECTED" });
    return behavior.number || reply({ display_phone_number: "+92 300 1234567", verified_name: "Nexora Digital", name_status: "APPROVED" });
  };
}

function makeSheets(overrides = {}) {
  return {
    inspectSpreadsheet: async () => ({
      title: "Test Sheet", tabs: ["Products", "Orders", "Settings"], productsTab: "Products",
      productsHeaders: PRODUCT_TITLES, ordersHeaders: ORDER_TITLES, hasSettingsTab: true,
    }),
    getSettings: async () => ({ shopName: "Nexora Digital" }),
    getProducts: async () => [{ name: "Watch", price: 2500, floorPrice: 2000, stock: 5 }],
    reserveStock: async () => ({ ok: true, before: 5, after: 4 }),
    releaseStock: async () => ({ ok: true, before: 4, after: 5 }),
    ...overrides,
  };
}

// Runs the doctor in the simulated world
async function run({ env = {}, fetchBehavior, sheets, gemini, alerts = [], ...options } = {}) {
  const fakeSheets = makeSheets(sheets);
  const load = (name) => {
    if (name === "./sheets") return fakeSheets;
    if (name === "./notify") return { notifyOwner: async (text) => alerts.push(text) };
    if (name === "@google/genai") {
      return {
        GoogleGenAI: class {
          models = { generateContent: async () => (gemini ? gemini() : { text: "ok" }) };
        },
      };
    }
    return require(name.startsWith(".") ? path.join(__dirname, name) : name);
  };
  return runDoctor({ env: { ...goodEnv, ...env }, fetch: makeFetch(fetchBehavior), load, folder, silent: true, ...options });
}

const find = (summary, name) => summary.results.filter((r) => r.name === name);


(async () => {
  // 1. A healthy setup
  let summary = await run({ url: "https://bot.example.com", sendTest: true });
  assert.strictEqual(summary.failed, 0, JSON.stringify(summary.results.filter((r) => r.status !== "PASS")));
  assert.strictEqual(summary.warned, 0);
  pass("a healthy setup passes every check, with no warnings");

  // 2. An expired or invalid token
  summary = await run({ fetchBehavior: { number: reply({ error: { code: 190, message: "Error validating access token" } }, false, 400) } });
  let r = find(summary, "Meta token")[0];
  assert(r && r.status === "FAIL" && /System users/.test(r.fix));
  pass("an expired token is caught, with the System User fix");

  // 3. A wrong phone number ID
  summary = await run({ fetchBehavior: { number: reply({ error: { code: 100, message: "Unsupported get request" } }, false, 400) } });
  r = find(summary, "Meta number")[0];
  assert(r && r.status === "FAIL" && /PHONE_NUMBER_ID/.test(r.fix));
  pass("a wrong phone number ID (or missing access) is caught");

  // 4. THE problem we lost hours on: the app is not subscribed to the account
  summary = await run({ fetchBehavior: { subscribed: reply({ data: [] }) } });
  r = find(summary, "Webhook subscription")[0];
  assert(r.status === "FAIL" && /subscribed_apps/.test(r.fix) && /receive|sends the bot nothing/.test(r.detail));
  pass("a missing webhook subscription (the silent 'nothing arrives' problem) is caught, with the exact fix");

  // 5. No WABA_ID: cannot check, so it says so
  const withoutWaba = { ...goodEnv };
  delete withoutWaba.WABA_ID;
  summary = await runDoctor({
    env: withoutWaba, fetch: makeFetch(), folder, silent: true,
    load: (name) => (name === "./sheets" ? makeSheets() : name === "./notify" ? { notifyOwner: async () => {} } : name === "@google/genai" ? { GoogleGenAI: class { models = { generateContent: async () => ({ text: "ok" }) }; } } : require(name.startsWith(".") ? path.join(__dirname, name) : name)),
  });
  r = find(summary, "Webhook subscription")[0];
  assert.strictEqual(r.status, "WARN");
  pass("without WABA_ID the subscription cannot be checked, and the doctor says so");

  // 6. Missing settings
  summary = await run({ env: { WHATSAPP_TOKEN: "", GEMINI_API_KEY: "" } });
  r = find(summary, "Settings in .env")[0];
  assert(r.status === "FAIL" && /WHATSAPP_TOKEN/.test(r.detail) && /GEMINI_API_KEY/.test(r.detail));
  pass("missing settings are listed by name");

  // 7. The sheet: no Orders tab
  summary = await run({ sheets: { inspectSpreadsheet: async () => ({ title: "S", tabs: ["Products"], productsTab: "Products", productsHeaders: PRODUCT_TITLES, ordersHeaders: null, hasSettingsTab: true }) } });
  r = find(summary, "Orders tab")[0];
  assert(r.status === "FAIL" && /Orders/.test(r.detail));
  pass("a missing Orders tab is caught");

  // 8. The sheet: an order title is wrong
  summary = await run({ sheets: { inspectSpreadsheet: async () => ({ title: "S", tabs: ["Products", "Orders"], productsTab: "Products", productsHeaders: PRODUCT_TITLES, ordersHeaders: ORDER_TITLES.filter((t) => t !== "Total"), hasSettingsTab: true }) } });
  r = find(summary, "Orders tab")[0];
  assert(r.status === "FAIL" && /Total/.test(r.detail));
  pass("a missing or misspelled order column is named");

  // 9. The mistake from real life: a column titled "Delivery" instead of DeliveryFee
  summary = await run({ sheets: { inspectSpreadsheet: async () => ({ title: "S", tabs: ["Products", "Orders"], productsTab: "Products", productsHeaders: ["Name", "Price", "Stock", "Delivery"], ordersHeaders: ORDER_TITLES, hasSettingsTab: true }) } });
  r = find(summary, "Products tab")[0];
  assert(r.status === "WARN" && /deliveryFee/.test(r.detail) && /FREE|free/.test(r.fix));
  pass("the 'Delivery' instead of 'DeliveryFee' mistake is caught before it shows customers free delivery");

  // 10. No Name or Price column
  summary = await run({ sheets: { inspectSpreadsheet: async () => ({ title: "S", tabs: ["Sheet1"], productsTab: "Sheet1", productsHeaders: ["Item", "Cost"], ordersHeaders: ORDER_TITLES, hasSettingsTab: true }) } });
  r = find(summary, "Products tab")[0];
  assert(r.status === "FAIL" && /price/.test(r.detail));
  pass("a products tab without a price column fails");

  // 11. ShopName not set
  summary = await run({ sheets: { getSettings: async () => ({ shopName: "our shop" }) } });
  assert.strictEqual(find(summary, "Settings tab")[0].status, "WARN");
  pass("an unset ShopName is flagged");

  // 12. Zero products read
  summary = await run({ sheets: { getProducts: async () => [] } });
  assert.strictEqual(find(summary, "Products read")[0].status, "FAIL");
  pass("reading zero products fails");

  // 13. Gemini: model gone vs busy
  summary = await run({ gemini: () => { const e = new Error("This model is no longer available to new users"); e.status = 404; throw e; } });
  r = find(summary, "Gemini (the AI)")[0];
  assert(r.status === "FAIL" && /GEMINI_MODEL/.test(r.fix));
  pass("a retired Gemini model is caught, with the fix");

  summary = await run({ gemini: () => { const e = new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'); e.status = 503; throw e; } });
  assert.strictEqual(find(summary, "Gemini (the AI)")[0].status, "WARN");
  pass("a busy Gemini (503) is only a warning, because the bot has a fallback");

  // 14. Public address checks
  summary = await run({ url: "https://bot.example.com", fetchBehavior: { health: reply("not the bot") } });
  assert.strictEqual(find(summary, "Public address")[0].status, "FAIL");
  summary = await run({ url: "https://bot.example.com", fetchBehavior: { handshake: reply("Forbidden", false, 403) } });
  r = find(summary, "Public address")[0];
  assert(r.status === "FAIL" && /verify token/.test(r.detail));
  pass("a public address that does not reach the bot, or a verify-token mismatch, is caught");

  // 15. The stock write test
  summary = await run({ writeTest: "Watch" });
  r = find(summary, "Stock write test")[0];
  assert(r.status === "PASS" && /5 -> 4 -> 5/.test(r.detail));
  pass("the stock write test takes 1 out and puts it back");

  summary = await run({ writeTest: "Watch", sheets: { releaseStock: async () => { throw new Error("Google is down"); } } });
  r = find(summary, "Stock write test")[0];
  assert(r.status === "FAIL" && /ONE LOWER/.test(r.detail));
  pass("if the stock cannot be put back, the doctor loudly says it is one lower");

  summary = await run({ writeTest: "Phone", sheets: { reserveStock: async () => ({ ok: false, reason: "product_not_found" }) } });
  assert.strictEqual(find(summary, "Stock write test")[0].status, "FAIL");
  pass("an unknown product name in the write test fails clearly");

  // 15b. No internet: the advice is about the connection, not about the keys
  const offline = async () => { throw new Error("fetch failed"); };
  summary = await run({ fetchBehavior: undefined, gemini: () => { throw new Error("fetch failed"); } });
  summary = await runDoctor({
    env: goodEnv, fetch: offline, folder, silent: true,
    load: (name) => (name === "./sheets" ? makeSheets({ inspectSpreadsheet: offline }) : name === "./notify" ? { notifyOwner: async () => {} } : name === "@google/genai" ? { GoogleGenAI: class { models = { generateContent: offline }; } } : require(name.startsWith(".") ? path.join(__dirname, name) : name)),
  });
  for (const name of ["Meta token and number", "Gemini (the AI)", "Google Sheet"]) {
    const line = find(summary, name)[0];
    assert(line && line.status === "FAIL" && /internet connection/.test(line.fix), name);
  }
  pass("with no internet, every failing check says to check the connection (not the keys)");

  // 16. Old Node.js
  summary = await run({ nodeVersion: "20.11.0" });
  assert.strictEqual(find(summary, "Node.js version")[0].status, "FAIL");
  summary = await run({ nodeVersion: "24.16.0" });
  assert.strictEqual(find(summary, "Node.js version")[0].status, "PASS");
  pass("Node older than 22.5 fails, Node 24 passes");

  // 17. A package missing from package.json
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ dependencies: { express: "1.0.0" } }));
  summary = await run();
  r = find(summary, "package.json")[0];
  assert(r.status === "FAIL" && /nodemailer/.test(r.detail) && /npm install/.test(r.fix));
  pass("packages missing from package.json are named, with the install command");

  fs.rmSync(folder, { recursive: true, force: true });
  console.log("\nAll tests passed.");
})().catch((error) => {
  console.error("TEST FAILED:", error.message);
  process.exit(1);
});
