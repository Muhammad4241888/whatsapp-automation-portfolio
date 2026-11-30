// columns-test.js
// Checks the column-matching rules. Run it with:  node columns-test.js
// Every line should say PASS.

const assert = require("assert");
const { toNumber, normalizeTitle, PRIVATE_COLUMNS, mapColumns } = require("./columns");

function pass(label) {
  console.log("PASS -", label);
}


// ---- Numbers people really type ----
assert.strictEqual(toNumber("200"), 200);
assert.strictEqual(toNumber("Rs 200"), 200);
assert.strictEqual(toNumber("1,200"), 1200);
assert.strictEqual(toNumber("200 PKR"), 200);
assert.strictEqual(toNumber("0"), 0);
assert(Number.isNaN(toNumber("")));
assert(Number.isNaN(toNumber("free")));
assert(Number.isNaN(toNumber(undefined)));
pass("numbers like 'Rs 200' and '1,200' are read; empty or text gives NaN");


// ---- Titles are matched ignoring capitals, spaces and underscores ----
assert.strictEqual(normalizeTitle("Delivery Fee"), "deliveryfee");
assert.strictEqual(normalizeTitle("delivery_fee"), "deliveryfee");
assert.strictEqual(normalizeTitle("DELIVERYFEE"), "deliveryfee");
pass("'Delivery Fee', 'delivery_fee' and 'DELIVERYFEE' all match");


// ---- A messy sheet: different titles for the same things ----
let { columns } = mapColumns(["Product Name", "Rate", "Min Price", "Qty", "Shipping", "Delivery Time", "Colors", "Details"]);
assert.strictEqual(columns.name, "Product Name");
assert.strictEqual(columns.price, "Rate");
assert.strictEqual(columns.floorPrice, "Min Price");
assert.strictEqual(columns.stock, "Qty");
assert.strictEqual(columns.deliveryFee, "Shipping");
assert.strictEqual(columns.deliveryDays, "Delivery Time");
assert.strictEqual(columns.options, "Colors");
assert.strictEqual(columns.description, "Details");
pass("a sheet with different titles is understood");


// ---- The mistake from real life: a column called just "Delivery" ----
({ columns } = mapColumns(["Name", "Price", "Delivery"]));
assert.strictEqual(columns.deliveryFee, null);
assert.strictEqual(columns.deliveryDays, null);
pass("a bare 'Delivery' is NOT guessed (it could mean fee or days)");


// ---- Missing and extra columns ----
({ columns } = mapColumns(["Name", "Price", "Material", "Notes to self"]));
assert.strictEqual(columns.name, "Name");
assert.strictEqual(columns.price, "Price");
assert.strictEqual(columns.stock, null);
pass("missing columns come back as null, and extra columns do no harm");


// ---- Extra columns can be found by a forgiving title ----
const { titleByNormalized } = mapColumns(["Name", "Price", "Warranty Period"]);
assert.strictEqual(titleByNormalized.get(normalizeTitle("warranty period")), "Warranty Period");
pass("an allowed extra column is found even if typed in different capitals");


// ---- Private columns are blocked ----
for (const title of ["FloorPrice", "Floor Price", "Cost Price", "Supplier", "Profit", "Min Price"]) {
  assert(PRIVATE_COLUMNS.includes(normalizeTitle(title)), `${title} should be private`);
}
pass("floor price, cost price, supplier and profit can never be shared");

console.log("\nAll tests passed.");
