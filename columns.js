// columns.js
// Helpers for reading a shop's Products tab even when the sheet is not perfect.
// These are plain functions with no Google code, so they can be tested alone
// (see columns-test.js).

// Turns what people really type in a cell into a number:
// "1,200" -> 1200,  "Rs 200" -> 200,  "200 PKR" -> 200.
// Returns NaN (not a number) if the cell is empty or has no digits.
function toNumber(value) {
  const cleaned = String(value ?? "").replace(/[^0-9.]/g, "");
  return cleaned === "" ? NaN : Number(cleaned);
}


// Makes a column title easy to compare. "Delivery Fee", "delivery_fee" and
// "DELIVERYFEE" all become "deliveryfee".
function normalizeTitle(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}


// For each thing the bot needs, the titles we accept (already normalized).
// A client's sheet may use any of them.
// We deliberately do NOT accept a bare "delivery": it could mean the fee
// or the days, and guessing wrong would show customers wrong information.
const COLUMN_ALIASES = {
  name: ["name", "productname", "product", "itemname", "item"],
  keywords: ["keywords", "keyword", "tags"],
  price: ["price", "rate", "listprice"],
  floorPrice: ["floorprice", "minprice", "minimumprice", "lowestprice"],
  options: ["options", "option", "colors", "colours", "variants", "sizes"],
  stock: ["stock", "quantity", "qty", "available"],
  deliveryDays: ["deliverydays", "deliverytime", "deliveryduration"],
  deliveryFee: ["deliveryfee", "deliverycharges", "deliverycharge", "shippingfee", "shippingcharges", "shipping"],
  description: ["description", "details", "about"],
};


// Columns that must NEVER be shared with customers, even if a shop lists
// them by mistake in the ExtraProductColumns setting.
const PRIVATE_COLUMNS = [
  ...COLUMN_ALIASES.floorPrice,
  "cost", "costprice", "purchaseprice", "buyingprice",
  "profit", "supplier", "suppliername",
];


// Matches each thing the bot needs to the real title used in this sheet.
// Returns:
//   columns: { price: "Rate", deliveryFee: "Delivery Fee", stock: null, ... }
//            (null means the sheet has no such column)
//   titleByNormalized: lets us look up any title, for the extra columns
function mapColumns(headerValues) {
  const titleByNormalized = new Map();
  for (const title of headerValues) {
    const normalized = normalizeTitle(title);
    if (normalized && !titleByNormalized.has(normalized)) {
      titleByNormalized.set(normalized, title);
    }
  }

  const columns = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    const match = aliases.find((alias) => titleByNormalized.has(alias));
    columns[field] = match ? titleByNormalized.get(match) : null;
  }

  return { columns, titleByNormalized };
}

module.exports = { toNumber, normalizeTitle, COLUMN_ALIASES, PRIVATE_COLUMNS, mapColumns };
