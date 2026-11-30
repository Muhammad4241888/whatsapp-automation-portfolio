// negotiation-test.js
// Checks the bargaining engine. Run it with:  node negotiation-test.js
// If every line says PASS, the rules work. If one fails, it stops and tells you which.

// Use a temporary database that disappears after the test (never the real bot.db)
process.env.DB_PATH = ":memory:";

const assert = require("assert");
const { negotiate, _resetForTests } = require("./negotiation");

// A sample product: list price 2500, floor price 2000
const watch = { name: "Watch", price: 2500, floorPrice: 2000 };

function pass(label) {
  console.log("PASS -", label);
}


// ---- Test 1: a normal bargaining conversation, step by step ----
_resetForTests();
let r = negotiate("a", watch, 1000);
assert.strictEqual(r.decision, "counter_offer");
assert.strictEqual(r.price_rs, 2300);
assert.strictEqual(r.is_final_offer, false);
pass("first lowball offer gets a counter of Rs 2300");

r = negotiate("a", watch, 1000);
assert.strictEqual(r.decision, "hold");
assert.strictEqual(r.price_rs, 2300);
pass("repeating the same offer does NOT lower the price");

r = negotiate("a", watch, 1500);
assert.strictEqual(r.decision, "counter_offer");
assert.strictEqual(r.price_rs, 2130);
pass("a better offer gets a second counter of Rs 2130");

r = negotiate("a", watch, 1800);
assert.strictEqual(r.decision, "counter_offer");
assert.strictEqual(r.price_rs, 2000);
assert.strictEqual(r.is_final_offer, true);
pass("third round reaches the floor and is marked FINAL");

r = negotiate("a", watch, 1900);
assert.strictEqual(r.decision, "final_offer_rejected");
assert.strictEqual(r.needs_owner, true);
pass("below the final offer: the bot stops and calls the owner");

r = negotiate("a", watch, 2000);
assert.strictEqual(r.decision, "accepted");
assert.strictEqual(r.price_rs, 2000);
pass("customer accepting the final price makes a deal");


// ---- Test 2: customer offers more than our next price ----
_resetForTests();
r = negotiate("b", watch, 2400);
assert.strictEqual(r.decision, "accepted");
assert.strictEqual(r.price_rs, 2400);
pass("an offer above our next step is accepted at the customer's price");


// ---- Test 3: customer offers more than the list price ----
_resetForTests();
r = negotiate("c", watch, 99999);
assert.strictEqual(r.price_rs, 2500);
pass("an offer above the list price is sold at the list price");


// ---- Test 4: a product with no room to discount ----
_resetForTests();
r = negotiate("d", { name: "Fixed", price: 1000, floorPrice: 1000 }, 500);
assert.strictEqual(r.decision, "no_discount_available");
assert.strictEqual(r.price_rs, 1000);
pass("floor = list price means no discount at all");


// ---- Test 5: "last price?" with no number ----
_resetForTests();
r = negotiate("e", watch, 0);
assert.strictEqual(r.price_rs, 2300);
r = negotiate("e", watch, 0);
assert.strictEqual(r.decision, "hold");
pass("asking for a discount without a number gives one counter, then holds");


// ---- Test 6: random chaos. The most important test. ----
// 2000 fake customers send 8 random offers each (including negative and
// huge ones). No price we ever return may be below the floor or above the list.
for (let customer = 0; customer < 2000; customer++) {
  _resetForTests();
  for (let i = 0; i < 8; i++) {
    const randomOffer = Math.floor(Math.random() * 3700) - 200;
    const result = negotiate("fuzz", watch, randomOffer);
    assert(
      result.price_rs >= watch.floorPrice && result.price_rs <= watch.price,
      `BAD PRICE ${result.price_rs} for offer ${randomOffer}`
    );
  }
}
pass("2000 random customers: no price ever below the floor or above the list");

console.log("\nAll tests passed.");
