// bot.js
// The "brain" of the bot. It takes the customer's message and decides the reply.
// Step 3: answers product questions using plain keyword matching.
// (Bargaining comes in Step 4, so it is not handled here yet.)

const { getProducts } = require("./sheets"); // products now come from Google Sheets
const { askLLM } = require("./llm");         // the LLM that talks to customers

// Remembers which product each customer was talking about, so that
// "price?" a moment later still means the same product.
// Key = customer's phone number, value = the product.
// Note: this memory is cleared when the server restarts. That is fine for now.
const lastProduct = new Map();

// Words that show what the customer wants to know.
// Customers write in English and Roman Urdu, so we list both.
const PRICE_WORDS = ["price", "cost", "rate", "how much", "kitne", "kitna", "qeemat"];
const DELIVERY_WORDS = ["delivery", "deliver", "shipping", "kitne din", "kab tak"];
const OPTION_WORDS = ["color", "colour", "size", "variant", "rang"];
const STOCK_WORDS = ["available", "stock", "hai", "milega"];


// Checks if the message contains at least one word from a list
function hasAny(text, words) {
  return words.some((word) => text.includes(word));
}


// Looks for a product the customer mentioned. Returns undefined if none.
function findProduct(products, text) {
  return products.find((product) =>
    product.keywords.some((keyword) => text.includes(keyword))
  );
}


// Main function: takes the customer's number and message, returns the reply text
// "async" because reading the Google Sheet takes a moment, so we must "await" it.
// This is the OLD keyword bot from Step 3. We keep it as a backup
// for the moments when the LLM is down.
async function getKeywordReply(customerNumber, rawText) {
  // Get the current product list (from the sheet, or from the 60-second cache)
  const products = await getProducts();

  // If the sheet could not be read and we have nothing saved, don't guess
  if (products.length === 0) {
    return "Sorry, please wait a moment. The owner will reply to you shortly.";
  }

  // Images or voice notes have no text, so use "" to avoid errors.
  // Lowercase so "PRICE" and "price" both match.
  const text = (rawText || "").toLowerCase();

  // Did the customer name a product in this message? If yes, remember it.
  const mentioned = findProduct(products, text);
  if (mentioned) {
    lastProduct.set(customerNumber, mentioned);
  }

  // The product we are talking about (just mentioned, or from earlier)
  const product = lastProduct.get(customerNumber);

  // We don't know the product yet: show the list and ask.
  if (!product) {
    const names = products.map((p) => `- ${p.name}`).join("\n");
    return `Assalam o Alaikum! Which product are you interested in?\n${names}`;
  }

  // From here on we know the product, so answer what was asked.

  if (hasAny(text, PRICE_WORDS)) {
    return `${product.name} is Rs ${product.price}.`;
  }

  if (hasAny(text, DELIVERY_WORDS)) {
    const fee = product.deliveryFee === 0 ? "Free delivery" : `Delivery charges: Rs ${product.deliveryFee}`;
    return `Delivery takes ${product.deliveryDays}. ${fee}.`;
  }

  if (hasAny(text, OPTION_WORDS)) {
    return `${product.name} - ${product.options}`;
  }

  if (hasAny(text, STOCK_WORDS)) {
    return product.stock > 0
      ? `Yes, ${product.name} is available.`
      : `Sorry, ${product.name} is out of stock right now.`;
  }

  // The question wasn't recognised (or they just named the product):
  // give a short summary of the product.
  return `${product.name}\n${product.description}\nPrice: Rs ${product.price}\n${product.options}\n\nAsk me about price, delivery, colors or availability.`;
}

// The function server.js calls for every customer message.
// 1st choice: the LLM.  If it fails: the keyword bot.
async function getReply(customerNumber, rawText) {
  // Images, voice notes, stickers etc. have no text
  if (!rawText) {
    return "Sorry, I can only read text messages right now. Please type your question.";
  }

  try {
    return await askLLM(customerNumber, rawText);
  } catch (error) {
    // The LLM is down or out of free quota: the customer still gets an answer
    console.error("LLM failed, using keyword fallback:", error.message);
    return await getKeywordReply(customerNumber, rawText);
  }
}

module.exports = { getReply };
