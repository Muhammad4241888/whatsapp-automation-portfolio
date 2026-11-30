// negotiation.js
// The bargaining engine. PLAIN CODE, no LLM.
// The LLM never decides a price. It only asks this file
// "what do we say to this offer?" and then phrases the answer nicely.
//
// How it works: between the list price and the floor price there is a "gap".
// With each round the customer pushes, we come down a bit more of that gap,
// until we reach the floor price. That last price is our FINAL offer.
//
// Each customer's progress is saved in the database (db.js), so it survives
// a restart. It is forgotten after 24 hours.

const db = require("./db");

// How much of the gap we give away at each round (0.4 = 40% of the gap).
// Each shop can set its own steps in the "Settings" tab of its sheet.
// These are the defaults. The last step must be 1, which means "the floor price".
// Example with list 2500 and floor 2000 (gap 500): 2300 -> 2130 -> 2000
const DEFAULT_STEPS = [0.4, 0.75, 1.0];


// Rounds to the nearest 10 rupees so we never say "Rs 2137"
function roundTo10(amount) {
  return Math.round(amount / 10) * 10;
}


// The price we are ready to offer at a given round
function priceForStep(product, stepIndex, steps) {
  // The last round is always exactly the floor price
  if (stepIndex >= steps.length - 1) return product.floorPrice;

  const gap = product.price - product.floorPrice;
  const price = roundTo10(product.price - gap * steps[stepIndex]);

  // Safety: never below the floor, never above the list price
  return Math.max(product.floorPrice, Math.min(product.price, price));
}


// The bargaining rules. It CHANGES the `state` object it is given and
// returns our decision. (negotiate() below loads and saves the state.)
function decide(state, product, offer, steps) {
  // A deal was already made: do not reopen the price
  if (state.dealPrice !== null) {
    return { decision: "deal_already_made", price_rs: state.dealPrice };
  }

  // This product has no room to discount (floor = list price)
  if (product.floorPrice >= product.price) {
    return { decision: "no_discount_available", price_rs: product.price };
  }

  // The customer offers our current price or more: deal at OUR price
  if (offer >= state.standingPrice) {
    state.dealPrice = state.standingPrice;
    return { decision: "accepted", price_rs: state.dealPrice };
  }

  // We already gave our final offer and the customer is still below it:
  // the bot cannot go lower, so the owner must step in.
  if (state.step >= steps.length) {
    return {
      decision: "final_offer_rejected",
      price_rs: state.standingPrice,
      is_final_offer: true,
      needs_owner: true,
    };
  }

  // The customer did not improve their offer: we hold our price.
  // This stops someone from asking "last price?" again and again
  // to drag the price down for free.
  if (state.step > 0 && offer <= state.lastOffer) {
    return { decision: "hold", price_rs: state.standingPrice, is_final_offer: false };
  }
  state.lastOffer = offer;

  // The price we would offer next
  const next = Math.min(state.standingPrice, priceForStep(product, state.step, steps));

  // The customer offered at least our next price: accept THEIR offer
  if (offer > 0 && offer >= next) {
    state.dealPrice = offer;
    return { decision: "accepted", price_rs: offer };
  }

  // Otherwise: make a counter-offer and move to the next round
  state.standingPrice = next;
  state.step += 1;
  return {
    decision: "counter_offer",
    price_rs: next,
    is_final_offer: state.step >= steps.length,
  };
}


// Main function.
//   customerNumber: who is bargaining
//   product:        the product object from the sheet
//   rawOffer:       the amount the customer offered (0 = asked for a discount
//                   or "last price" without naming a number)
//   steps:          this shop's concession steps (defaults are used if not given)
// Returns an object describing our decision.
function negotiate(customerNumber, product, rawOffer, steps = DEFAULT_STEPS) {
  // Clean the offer: a number that is never negative
  const offer = Math.max(0, Number(rawOffer) || 0);

  const key = `${customerNumber}|${product.name.toLowerCase()}`;

  // Load this customer's progress, or start fresh
  const state = db.getNegotiation(key) || {
    step: 0,                       // how many rounds we have already given
    standingPrice: product.price,  // the price we currently quote
    lastOffer: 0,                  // the customer's previous offer
    dealPrice: null,               // set once the deal is agreed
  };

  const result = decide(state, product, offer, steps);

  db.saveNegotiation(key, state); // remember it, even after a restart
  return result;
}


// Used by the order step: the price a customer agreed on, if any
function getAgreedPrice(customerNumber, productName) {
  const state = db.getNegotiation(`${customerNumber}|${productName.toLowerCase()}`);
  return state ? state.dealPrice : null;
}

// Only for the test file: wipes all bargaining memory
function _resetForTests() {
  db.clearNegotiations();
}

module.exports = { negotiate, getAgreedPrice, _resetForTests };
