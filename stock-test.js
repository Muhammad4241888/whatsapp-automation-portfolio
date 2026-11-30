// stock-test.js
// Tests the stock logic against a SIMULATED Google Sheet kept in memory.
// (No internet and no real sheet are used, so your real stock is never touched.)
// Run it with:  node stock-test.js

process.env.SHEET_ID = "fake-sheet";
process.env.DB_PATH = ":memory:";

const assert = require("assert");
const Module = require("module");

function pass(label) {
  console.log("PASS -", label);
}

// ---- The fake spreadsheet ----
const headers = ["Name", "Keywords", "Price", "FloorPrice", "Options", "Stock", "DeliveryDays", "DeliveryFee", "Description"];
const sheetRows = [
  ["Watch", "watch", 2500, 2000, "", 5, "3 days", 200, ""],
  ["Earbuds", "earbuds", 3200, 2700, "", 0, "2 days", 0, ""],
];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeSheet {
  headerValues = headers;
  async getRows() {
    // A real sheet hands back a SNAPSHOT of the values as they were when you asked,
    // and the answer arrives a little later. We copy the values first, then wait,
    // exactly like that. (This is what makes a missing lock show up as a failure.)
    const snapshot = sheetRows.map((values) => [...values]);
    await wait(5);
    return snapshot.map((values, index) => ({
      rowNumber: index + 2, // row 1 is the titles
      get: (title) => values[headers.indexOf(title)],
    }));
  }
  async loadCells() {
    await wait(3);
  }
  getCell(rowIndex, columnIndex) {
    return {
      set value(newValue) {
        sheetRows[rowIndex - 1][columnIndex] = newValue;
      },
    };
  }
  async saveUpdatedCells() {
    await wait(5);
  }
}

class FakeSpreadsheet {
  constructor() {
    this.sheetsByIndex = [new FakeSheet()];
    this.sheetsByTitle = {}; // no Settings tab: the defaults are used
  }
  async loadInfo() {}
}

// Make the code use the fake sheet instead of Google
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "google-spreadsheet") return { GoogleSpreadsheet: FakeSpreadsheet };
  if (request === "google-auth-library") return { JWT: class {} };
  if (request === "./google-key.json") return { client_email: "robot@test", private_key: "key" };
  return realLoad.call(this, request, ...rest);
};

const { reserveStock, releaseStock, getProducts } = require("./sheets");
const stockOf = (index) => sheetRows[index][5];


(async () => {
  // 1. A normal order reduces the stock
  let result = await reserveStock("Watch", 2);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.before, 5);
  assert.strictEqual(result.after, 3);
  assert.strictEqual(stockOf(0), 3);
  assert.strictEqual(typeof stockOf(0), "number");
  pass("ordering 2 of 5 leaves 3 in the sheet");

  // 2. Asking for more than is left is refused, and nothing changes
  result = await reserveStock("Watch", 4);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "not_enough_stock");
  assert.strictEqual(result.available, 3);
  assert.strictEqual(stockOf(0), 3);
  pass("asking for 4 when 3 are left is refused and the stock is unchanged");

  // 3. Putting items back
  result = await releaseStock("Watch", 2);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(stockOf(0), 5);
  pass("items can be put back (used when saving an order fails)");

  // 4. The name is matched ignoring capitals and spaces
  result = await reserveStock("  WATCH ", 1);
  assert.strictEqual(result.ok, true);
  assert.strictEqual(stockOf(0), 4);
  pass("the product name is found even with different capitals");

  // 5. An unknown product
  result = await reserveStock("Phone", 1);
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.reason, "product_not_found");
  pass("an unknown product is reported, not guessed");

  // 6. Out of stock stays out of stock
  result = await reserveStock("Earbuds", 1);
  assert.strictEqual(result.reason, "not_enough_stock");
  assert.strictEqual(result.available, 0);
  assert.strictEqual(stockOf(1), 0);
  pass("a product with 0 stock cannot be ordered");

  // 7. THE IMPORTANT ONE: 10 customers order the last items at the same moment.
  // Stock is 4, so exactly 4 may succeed and 6 must be refused. Nobody gets an item that is not there.
  const attempts = await Promise.all(Array.from({ length: 10 }, () => reserveStock("Watch", 1)));
  const succeeded = attempts.filter((a) => a.ok).length;
  assert.strictEqual(succeeded, 4);
  assert.strictEqual(attempts.filter((a) => a.reason === "not_enough_stock").length, 6);
  assert.strictEqual(stockOf(0), 0);
  pass("10 customers ordering at the same moment: exactly 4 succeed, 6 are refused, stock ends at 0");

  // 8. The product list the bot shows is refreshed right after an order
  const products = await getProducts();
  assert.strictEqual(products.find((p) => p.name === "Watch").stock, 0);
  pass("the bot sees the new stock immediately (it does not wait for the 60-second refresh)");

  console.log("\nAll tests passed.");
  process.exit(0);
})().catch((error) => {
  console.error("TEST FAILED:", error.message);
  process.exit(1);
});
