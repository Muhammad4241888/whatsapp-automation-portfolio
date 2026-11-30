// orders-test.js
// Tests the order flow: stock reduction, giving stock back, and the owner alerts.
// The sheet and the alerts are simulated, so nothing real is touched.
// Run it with:  node orders-test.js

process.env.DB_PATH = ":memory:";

const assert = require("assert");
const os = require("os");
const Module = require("module");

// The order code writes a backup file in the current folder. Use a temporary one.
process.chdir(os.tmpdir());

function pass(label) {
  console.log("PASS -", label);
}

// ---- Simulated sheet and alerts ----
const calls = { reserved: [], released: [], saved: [] };
const alerts = [];
const behavior = {
  reserve: async () => ({ ok: true, before: 5, after: 3 }),
  release: async () => ({ ok: true }),
  save: async () => {},
  settings: { lowStockAlert: 2 },
};

const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "./sheets") {
    return {
      saveOrder: async (order) => {
        calls.saved.push(order);
        return behavior.save(order);
      },
      reserveStock: async (name, quantity) => {
        calls.reserved.push({ name, quantity });
        return behavior.reserve(name, quantity);
      },
      releaseStock: async (name, quantity) => {
        calls.released.push({ name, quantity });
        return behavior.release(name, quantity);
      },
      getSettings: async () => behavior.settings,
    };
  }
  if (request === "./notify") {
    return { notifyOwner: async (text) => alerts.push(text) };
  }
  return realLoad.call(this, request, ...rest);
};

const { placeOrder } = require("./orders");

const watch = { name: "Watch", price: 2500, floorPrice: 2000, stock: 5, deliveryFee: 200, deliveryDays: "3 days" };
const details = { customer_name: "Ali Khan", address: "House 5, Street 2, Lahore", quantity: 2, option: "Brown" };

function reset() {
  calls.reserved.length = 0;
  calls.released.length = 0;
  calls.saved.length = 0;
  alerts.length = 0;
  behavior.reserve = async () => ({ ok: true, before: 5, after: 3 });
  behavior.release = async () => ({ ok: true });
  behavior.save = async () => {};
}


(async () => {
  // 1. A normal order
  reset();
  let result = await placeOrder("923000000001", watch, details);
  assert.strictEqual(result.saved, true);
  assert.deepStrictEqual(calls.reserved, [{ name: "Watch", quantity: 2 }]);
  assert.strictEqual(calls.saved.length, 1);
  assert.strictEqual(calls.saved[0].Total, 2500 * 2 + 200);
  assert(alerts.some((a) => a.startsWith("NEW ORDER")));
  assert(!alerts.some((a) => a.includes("LOW STOCK")));
  pass("a normal order reduces the stock by the quantity, saves the order and alerts the owner");

  // 2. Not enough stock left (someone bought it a moment ago)
  reset();
  behavior.reserve = async () => ({ ok: false, reason: "not_enough_stock", available: 1 });
  result = await placeOrder("923000000002", watch, details);
  assert.strictEqual(result.saved, false);
  assert.strictEqual(result.problem, "only 1 left in stock");
  assert.strictEqual(calls.saved.length, 0);
  pass("if the stock ran out meanwhile, the order is refused and nothing is saved");

  // 3. Saving the order fails: the stock goes back
  reset();
  behavior.save = async () => {
    throw new Error("Google is down");
  };
  result = await placeOrder("923000000003", watch, details);
  assert.strictEqual(result.saved, false);
  assert.strictEqual(result.needs_owner, true);
  assert.deepStrictEqual(calls.released, [{ name: "Watch", quantity: 2 }]);
  assert(alerts.some((a) => a.startsWith("ORDER NOT SAVED")));
  pass("if saving the order fails, the stock is put back and the owner gets every detail");

  // 4. Saving fails AND the stock cannot be put back: the owner is told to fix it
  reset();
  behavior.save = async () => {
    throw new Error("Google is down");
  };
  behavior.release = async () => {
    throw new Error("still down");
  };
  await placeOrder("923000000004", watch, details);
  assert(alerts.some((a) => a.includes("could not be put back")));
  pass("if the stock cannot be put back either, the owner is told to correct it by hand");

  // 5. Google fails when reducing the stock: the sale is NOT lost
  reset();
  behavior.reserve = async () => {
    throw new Error("Google is down");
  };
  result = await placeOrder("923000000005", watch, details);
  assert.strictEqual(result.saved, true);
  assert(alerts.some((a) => a.startsWith("STOCK NOT UPDATED")));
  pass("if the stock cannot be updated, the order is still taken and the owner is told to update it");

  // 6. Low stock alert, once per product
  reset();
  behavior.reserve = async () => ({ ok: true, before: 4, after: 2 });
  await placeOrder("923000000006", { ...watch, name: "Bag" }, details);
  assert(alerts.some((a) => a.startsWith("LOW STOCK") && a.includes("Bag: 2 left")));
  alerts.length = 0;
  await placeOrder("923000000007", { ...watch, name: "Bag" }, details);
  assert(!alerts.some((a) => a.includes("LOW STOCK")));
  pass("a low-stock alert is sent once, not after every order");

  // 7. Sold out
  reset();
  behavior.reserve = async () => ({ ok: true, before: 2, after: 0 });
  await placeOrder("923000000008", { ...watch, name: "Shoes" }, details);
  assert(alerts.some((a) => a.startsWith("OUT OF STOCK") && a.includes("Shoes: 0 left")));
  pass("selling the last item sends an OUT OF STOCK alert");

  // 8. Bad details are refused BEFORE any stock is touched
  reset();
  result = await placeOrder("923000000009", watch, { ...details, address: "Lahore" });
  assert.strictEqual(result.saved, false);
  assert.strictEqual(calls.reserved.length, 0);
  pass("a bad address is refused before the stock is touched");

  console.log("\nAll tests passed.");
  process.exit(0);
})().catch((error) => {
  console.error("TEST FAILED:", error.message);
  process.exit(1);
});
