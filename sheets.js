// sheets.js
// Reads the product list from your brother's Google Sheet.
// He edits the sheet like Excel; the bot picks up the changes automatically.

const { GoogleSpreadsheet } = require("google-spreadsheet");
const { JWT } = require("google-auth-library");
const { toNumber, normalizeTitle, COLUMN_ALIASES, PRIVATE_COLUMNS, mapColumns } = require("./columns");

// The key file you downloaded from Google Cloud (the "robot account" login).
// Keep it private, and never upload it anywhere.
const credentials = require("./google-key.json");

// Log in to Google as the robot account.
// This scope lets it read products AND write orders. (It can still only
// touch spreadsheets that were shared with its email.)
const auth = new JWT({
  email: credentials.client_email,
  key: credentials.private_key,
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});

// --- Cache -------------------------------------------------------------
// Reading the sheet takes about a second, and Google limits how often we can
// ask. So we keep the last result in memory and reuse it for 60 seconds.
// This means a change in the sheet shows up in the bot within a minute.
const CACHE_SECONDS = 60;
let cachedProducts = [];
let lastLoadedAt = 0;


// Prints a warning only the first time, so the terminal is not flooded
// (the sheet is re-read every minute).
const warnedMessages = new Set();
function warnOnce(message) {
  if (warnedMessages.has(message)) return;
  warnedMessages.add(message);
  console.warn(message);
}

// What happens when an OPTIONAL column is missing from the sheet
const MISSING_COLUMN_EFFECT = {
  keywords: "Only the product name is used to recognise it.",
  floorPrice: "No discounts will be given.",
  options: "The bot will have no color/size details.",
  stock: "Every product is treated as OUT OF STOCK.",
  deliveryDays: "The delivery time will be unknown.",
  deliveryFee: "Delivery is treated as FREE.",
  description: "Products will have no description.",
};


// Reads every row of the products tab and turns it into a product object.
// extraColumnNames: the extra information columns the shop allowed the bot
// to share (from the ExtraProductColumns setting).
async function loadProductsFromSheet(extraColumnNames = []) {
  const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth);
  await doc.loadInfo();

  const sheet = doc.sheetsByIndex[0]; // the first tab of the spreadsheet
  const rows = await sheet.getRows();

  // Match our fields to this sheet's real column titles, ignoring capitals
  // and spaces ("Delivery Fee" works as well as "DeliveryFee").
  const { columns, titleByNormalized } = mapColumns(sheet.headerValues);

  // Name and Price are essential. Without them the bot cannot sell anything,
  // so we stop with a clear message (the last good product list stays in use).
  const missingEssential = ["name", "price"].filter((field) => !columns[field]);
  if (missingEssential.length > 0) {
    throw new Error(
      `The products tab has no column for: ${missingEssential.join(", ")}. ` +
        `Titles found: ${sheet.headerValues.join(", ")}`
    );
  }

  // The other columns are optional, but we say loudly what a missing one means
  for (const field of Object.keys(MISSING_COLUMN_EFFECT)) {
    if (!columns[field]) {
      warnOnce(
        `The products tab has no ${field} column (accepted titles: ${COLUMN_ALIASES[field].join(", ")}). ` +
          MISSING_COLUMN_EFFECT[field]
      );
    }
  }

  // Work out which extra columns the bot may share with customers
  const extraTitles = [];
  for (const label of extraColumnNames) {
    const normalized = normalizeTitle(label);

    if (PRIVATE_COLUMNS.includes(normalized)) {
      warnOnce(`ExtraProductColumns: "${label}" is private, so it will never be shared with customers.`);
      continue;
    }

    const realTitle = titleByNormalized.get(normalized);
    if (!realTitle) {
      warnOnce(`ExtraProductColumns: there is no column named "${label}" in the products tab.`);
      continue;
    }
    extraTitles.push(realTitle);
  }

  const products = [];

  for (const row of rows) {
    // Reads a cell by field name, using whatever title this sheet uses
    const cell = (field) => (columns[field] ? row.get(columns[field]) : undefined);

    const name = String(cell("name") || "").trim();
    const price = toNumber(cell("price"));

    // Skip rows that are empty or have no valid price, instead of crashing.
    // (This protects the bot from a mistake in the sheet.)
    if (!name || !price) {
      if (name) warnOnce(`Skipping "${name}": Price is missing or not a number`);
      continue;
    }

    // Keywords are typed in one cell, separated by commas: "watch, leather watch"
    // We also add the product name itself as a keyword automatically.
    const keywords = String(cell("keywords") || "")
      .split(",")
      .map((word) => word.trim().toLowerCase())
      .filter((word) => word !== "");
    keywords.push(name.toLowerCase());

    // Stock: if the cell is empty or has no number, treat the product as out of stock
    let stock = toNumber(cell("stock"));
    if (Number.isNaN(stock)) {
      if (columns.stock) warnOnce(`"${name}": Stock is empty or has no number, so it is treated as OUT OF STOCK.`);
      stock = 0;
    }

    // Delivery fee: if the cell is empty or has no number, treat delivery as free,
    // but say so loudly, because that is an easy mistake to miss.
    let deliveryFee = toNumber(cell("deliveryFee"));
    if (Number.isNaN(deliveryFee)) {
      if (columns.deliveryFee) {
        warnOnce(
          `"${name}": the delivery fee is empty or has no number, so delivery is treated as FREE. ` +
            `Type 0 in the sheet if delivery is really free.`
        );
      }
      deliveryFee = 0;
    }

    // The extra information columns the shop allowed (e.g. Material, Warranty)
    const extras = {};
    for (const title of extraTitles) {
      const value = String(row.get(title) || "").trim();
      if (value) extras[title] = value;
    }

    products.push({
      name: name,
      keywords: keywords,
      price: price,
      // If the floor price is missing, use the normal price. That is the
      // safe choice: the bot will never discount a product by accident.
      floorPrice: toNumber(cell("floorPrice")) || price,
      options: cell("options") || "",
      stock: stock,
      deliveryDays: cell("deliveryDays") || "",
      deliveryFee: deliveryFee,
      description: cell("description") || "",
      extras: extras,
    });
  }

  return products;
}


// The function the rest of the bot uses to get products
async function getProducts() {
  const ageInSeconds = (Date.now() - lastLoadedAt) / 1000;

  // If we loaded recently, reuse the saved list
  if (cachedProducts.length > 0 && ageInSeconds < CACHE_SECONDS) {
    return cachedProducts;
  }

  try {
    // The Settings tab says which extra columns the bot may share
    const settings = await getSettings();
    cachedProducts = await loadProductsFromSheet(settings.extraProductColumns);
    lastLoadedAt = Date.now();
  } catch (error) {
    // If Google fails, keep using the last good list instead of breaking
    console.error("Could not read the Google Sheet:", error.message);
  }

  return cachedProducts;
}

// Adds one order as a new row at the bottom of the "Orders" tab.
// The keys of the `order` object must match the column titles in row 1 of that tab.
async function saveOrder(order) {
  const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth);
  await doc.loadInfo();

  const sheet = doc.sheetsByTitle["Orders"]; // find the tab by its name
  if (!sheet) throw new Error('The spreadsheet has no tab named "Orders"');

  await sheet.loadHeaderRow(); // read the column titles from row 1

  // raw: true saves the values exactly as given. Without it, Google Sheets
  // would turn the phone number 0300123... into 300123... (losing the zero).
  await sheet.addRow(order, { raw: true });
}

// ---------------------------------------------------------------
// Shop settings: each shop edits these in the "Settings" tab of its sheet
// (two columns: Key and Value). If the tab or a row is missing, the
// defaults below are used, so the bot never breaks because of a missing setting.
// ---------------------------------------------------------------
const DEFAULT_SETTINGS = {
  shopName: "our shop",
  paymentMethods: "Cash on delivery",
  deliveryCities: "all over Pakistan",
  returnPolicy: "not specified",
  workingHours: "not specified",
  extraInstructions: "",
  bulkThreshold: 5,
  bargainSteps: [0.4, 0.75, 1],
  extraProductColumns: [], // extra information columns the bot may share
  lowStockAlert: 3,        // tell the owner when a product has this many left (or fewer)
  metaFreeMessages: 1000,  // free messages per month (used for the cost estimate)
  metaPriceUsd: 0.015,     // price per extra message in US dollars (estimate only)
  usdToPkr: 280,           // dollar to rupee rate for the estimate
};

// Turns "0.4, 0.75, 1" into [0.4, 0.75, 1]. If it is not valid, the defaults are used.
// Valid means: each step is bigger than the one before, between 0 and 1, and the last is 1.
function parseSteps(text) {
  const steps = String(text || "")
    .split(",")
    .map((part) => Number(part.trim()));

  const valid =
    steps.length >= 1 &&
    steps.every((n, i) => n > 0 && n <= 1 && (i === 0 || n > steps[i - 1])) &&
    steps[steps.length - 1] === 1;

  return valid ? steps : DEFAULT_SETTINGS.bargainSteps;
}

// Reads a number from a settings cell, or uses the default if it is empty or not a number
function numberOr(value, fallback) {
  const number = Number(value);
  return value !== undefined && value !== "" && !Number.isNaN(number) ? number : fallback;
}

let cachedSettings = DEFAULT_SETTINGS;
let settingsLoadedAt = 0;

async function getSettings() {
  // Same 60-second cache as the products
  if (Date.now() - settingsLoadedAt < CACHE_SECONDS * 1000) return cachedSettings;

  try {
    const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth);
    await doc.loadInfo();

    const sheet = doc.sheetsByTitle["Settings"];
    if (sheet) {
      const rows = await sheet.getRows();

      // Build a simple lookup: { shopname: "Danish.shop", ... }
      const values = {};
      for (const row of rows) {
        const key = (row.get("Key") || "").trim().toLowerCase();
        const value = (row.get("Value") || "").trim();
        if (key && value) values[key] = value;
      }

      // Tell us what was found, so a problem is easy to see in the terminal
      console.log(
        `Settings tab read: ${rows.length} rows, keys found: ${Object.keys(values).join(", ") || "none"}`
      );
      if (Object.keys(values).length === 0) {
        console.warn('The Settings tab has no usable rows. Row 1 must have the titles "Key" and "Value", with the settings below them.');
      }

      cachedSettings = {
        shopName: values["shopname"] || DEFAULT_SETTINGS.shopName,
        paymentMethods: values["paymentmethods"] || DEFAULT_SETTINGS.paymentMethods,
        deliveryCities: values["deliverycities"] || DEFAULT_SETTINGS.deliveryCities,
        returnPolicy: values["returnpolicy"] || DEFAULT_SETTINGS.returnPolicy,
        workingHours: values["workinghours"] || DEFAULT_SETTINGS.workingHours,
        extraInstructions: values["extrainstructions"] || "",
        bulkThreshold: Number(values["bulkthreshold"]) || DEFAULT_SETTINGS.bulkThreshold,
        bargainSteps: parseSteps(values["bargainsteps"]),
        // "Material, Warranty, Brand" becomes ["Material", "Warranty", "Brand"]
        extraProductColumns: (values["extraproductcolumns"] || "")
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name !== ""),
        lowStockAlert: numberOr(values["lowstockalert"], DEFAULT_SETTINGS.lowStockAlert),
        metaFreeMessages: numberOr(values["metafreemessages"], DEFAULT_SETTINGS.metaFreeMessages),
        metaPriceUsd: numberOr(values["metapriceusd"], DEFAULT_SETTINGS.metaPriceUsd),
        usdToPkr: numberOr(values["usdtopkr"], DEFAULT_SETTINGS.usdToPkr),
      };
    } else {
      const names = doc.sheetsByIndex.map((tab) => `"${tab.title}"`).join(", ");
      console.warn(`No tab named "Settings" found. Tabs in this spreadsheet: ${names}`);
    }
    settingsLoadedAt = Date.now();
  } catch (error) {
    // Keep using the last good settings if Google fails
    console.error("Could not read the Settings tab:", error.message);
  }

  return cachedSettings;
}

// ---------------------------------------------------------------
// Stock: take items out of the Stock column when an order is placed
// ---------------------------------------------------------------

// Two orders at the same moment must not both take the last item.
// This "lock" makes stock changes happen ONE AT A TIME, in order.
let stockLock = Promise.resolve();
function withStockLock(task) {
  const run = stockLock.then(() => task());
  stockLock = run.catch(() => {}); // an error must not block the orders behind it
  return run;
}

// Adds `change` to a product's stock (negative = take items out).
// It always reads the CURRENT number from the sheet (never the 60-second copy),
// and it changes ONLY the one stock cell, so nothing else in the row is touched.
// Returns { ok: true, before, after } or { ok: false, reason, available? }.
async function changeStock(productName, change) {
  return withStockLock(async () => {
    const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth);
    await doc.loadInfo();

    const sheet = doc.sheetsByIndex[0];
    const rows = await sheet.getRows();
    const { columns } = mapColumns(sheet.headerValues);

    if (!columns.name || !columns.stock) return { ok: false, reason: "no_stock_column" };

    // Find the product's row by its name
    const wanted = normalizeTitle(productName);
    const row = rows.find((r) => normalizeTitle(r.get(columns.name)) === wanted);
    if (!row) return { ok: false, reason: "product_not_found" };

    const current = toNumber(row.get(columns.stock));
    if (Number.isNaN(current)) return { ok: false, reason: "stock_not_a_number" };

    const updated = current + change;
    if (updated < 0) return { ok: false, reason: "not_enough_stock", available: current };

    // Write ONLY the stock cell (row.rowNumber counts the title row as row 1)
    const rowIndex = row.rowNumber - 1;
    const columnIndex = sheet.headerValues.indexOf(columns.stock);
    await sheet.loadCells({
      startRowIndex: rowIndex,
      endRowIndex: rowIndex + 1,
      startColumnIndex: columnIndex,
      endColumnIndex: columnIndex + 1,
    });
    sheet.getCell(rowIndex, columnIndex).value = updated;
    await sheet.saveUpdatedCells();

    lastLoadedAt = 0; // the saved product list is out of date: read the sheet again next time
    return { ok: true, before: current, after: updated };
  });
}

// Take items out of stock for an order
function reserveStock(productName, quantity) {
  return changeStock(productName, -quantity);
}

// Put items back (used if saving the order fails after the stock was reduced)
function releaseStock(productName, quantity) {
  return changeStock(productName, quantity);
}

// ---------------------------------------------------------------
// A look at the spreadsheet's structure, used by doctor.js to check a sheet
// before going live. It only READS the titles in row 1 of the tabs the bot uses.
// ---------------------------------------------------------------
async function inspectSpreadsheet() {
  const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth);
  await doc.loadInfo();

  // The titles in row 1 of a tab (an empty list if the tab is empty, null if there is no such tab)
  async function titlesOf(sheet) {
    if (!sheet) return null;
    try {
      await sheet.loadHeaderRow();
      return [...sheet.headerValues];
    } catch (error) {
      return []; // the tab exists but row 1 is empty
    }
  }

  return {
    title: doc.title,
    tabs: doc.sheetsByIndex.map((tab) => tab.title),
    productsTab: doc.sheetsByIndex[0] ? doc.sheetsByIndex[0].title : null,
    productsHeaders: await titlesOf(doc.sheetsByIndex[0]),
    ordersHeaders: await titlesOf(doc.sheetsByTitle["Orders"]),
    hasSettingsTab: Boolean(doc.sheetsByTitle["Settings"]),
  };
}

module.exports = { getProducts, saveOrder, getSettings, reserveStock, releaseStock, inspectSpreadsheet };
