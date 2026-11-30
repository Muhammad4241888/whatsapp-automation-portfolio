// orders.js
// Step 6a: taking orders.
// The LLM collects the customer's details in chat, but THIS file checks them,
// calculates the money, and saves the order. The LLM never decides a price or total.

const fs = require("fs");
const { getAgreedPrice } = require("./negotiation");
const { saveOrder, reserveStock, releaseStock, getSettings } = require("./sheets");
const { notifyOwner } = require("./notify"); // sends the alert (email + ntfy)
const db = require("./db");                  // the bot's memory (see db.js)

// The same order is not saved twice within this time (remembered in the database)
const DUPLICATE_WINDOW_MINUTES = 10;


// Keeps only digits and "+" from a phone number
function cleanPhone(raw) {
  return String(raw || "").replace(/[^0-9+]/g, "");
}


// Turns an order into the text your brother reads on Telegram.
// The wa.me link opens a WhatsApp chat with the customer when tapped.
function describeOrder(order) {
  return [
    `Order ${order.OrderID}`,
    `${order.Product}${order.Option ? " (" + order.Option + ")" : ""} x ${order.Quantity}`,
    `Price: Rs ${order.UnitPrice} each + Rs ${order.DeliveryFee} delivery`,
    `TOTAL: Rs ${order.Total}`,
    `Name: ${order.Name}`,
    `Phone: ${order.Phone}`,
    `Address: ${order.Address}`,
    `Chat with customer: https://wa.me/${order.WhatsApp}`,
  ].join("\n");
}


async function placeOrder(customerNumber, product, details) {
  // ---- 1. Clean and check what the LLM collected ----
  // We never trust it blindly: a check here protects the sheet from junk.
  const name = String(details.customer_name || "").trim();
  const address = String(details.address || "").trim();
  const option = String(details.option || "").trim();
  const quantity = Math.floor(Number(details.quantity));

  // If the customer gave no other phone number, use their WhatsApp number
  const phone = cleanPhone(details.phone) || customerNumber;
  const phoneDigits = phone.replace(/\D/g, "");

  if (name.length < 2) {
    return { saved: false, problem: "the customer's name is missing" };
  }
  if (address.length < 10) {
    return { saved: false, problem: "the full delivery address is missing (house, street, city)" };
  }
  if (phoneDigits.length < 10 || phoneDigits.length > 13) {
    return { saved: false, problem: "the phone number looks invalid" };
  }
  if (!quantity || quantity < 1 || quantity > 50) {
    return { saved: false, problem: "the quantity is missing or invalid" };
  }
  if (product.stock < quantity) {
    return {
      saved: false,
      problem: product.stock === 0 ? "this product is out of stock" : `only ${product.stock} left in stock`,
    };
  }

  // ---- 2. Block accidental duplicates ----
  const duplicateKey = `order|${customerNumber}|${product.name}`;
  if (db.recentlyDone(duplicateKey, DUPLICATE_WINDOW_MINUTES * 60 * 1000)) {
    return { saved: false, problem: "this order was already placed a moment ago" };
  }

  // ---- 3. The money, calculated by code ----
  // Price = the price agreed in bargaining, or the list price if none.
  const unitPrice = getAgreedPrice(customerNumber, product.name) ?? product.price;
  const total = unitPrice * quantity + product.deliveryFee;
  const orderId = "ORD-" + Date.now().toString(36).toUpperCase().slice(-6);

  const order = {
    OrderID: orderId,
    Date: new Date().toLocaleString("en-PK", { timeZone: "Asia/Karachi" }),
    WhatsApp: customerNumber,
    Name: name,
    Phone: phone,
    Address: address,
    Product: product.name,
    Option: option,
    Quantity: quantity,
    UnitPrice: unitPrice,
    DeliveryFee: product.deliveryFee,
    Total: total,
    Status: "New",
  };

  // ---- 4. Take the items out of stock ----
  // This reads the CURRENT stock from the sheet (not the 60-second copy) and
  // changes it one order at a time, so two customers can never both buy the last item.
  let stockResult = null;
  let stockProblem = null; // set if we could not update the stock number

  try {
    stockResult = await reserveStock(product.name, quantity);
  } catch (error) {
    stockProblem = error.message; // for example Google could not be reached
  }

  if (stockResult && !stockResult.ok) {
    if (stockResult.reason === "not_enough_stock") {
      // Someone else bought it a moment ago: do not take the order
      return {
        saved: false,
        problem:
          stockResult.available === 0
            ? "this product is out of stock"
            : `only ${stockResult.available} left in stock`,
      };
    }
    stockProblem = stockResult.reason; // another reason: we could not update the number
  }
  const stockWasReduced = Boolean(stockResult && stockResult.ok);

  // ---- 5. Save: first a local backup, then the Google Sheet ----
  // The backup means an order is never lost, even if Google is down.
  try {
    // Where the backup lives can be set with ORDERS_BACKUP_PATH (useful with several clients)
    const backupPath = process.env.ORDERS_BACKUP_PATH || "orders-backup.jsonl";
    fs.mkdirSync(require("path").dirname(backupPath), { recursive: true });
    fs.appendFileSync(backupPath, JSON.stringify(order) + "\n");
  } catch (error) {
    console.error("Could not write the backup file:", error.message);
  }

  try {
    await saveOrder(order);
  } catch (error) {
    console.error("Could not save the order to the sheet:", error.message);

    // The order was not saved, so give the items back to the stock
    let stockNote = "";
    if (stockWasReduced) {
      try {
        await releaseStock(product.name, quantity);
      } catch (releaseError) {
        stockNote = `\n\nNOTE: ${quantity} item(s) were taken out of the Stock column and could not be put back. Please fix the stock by hand.`;
      }
    }

    // The order is NOT in the sheet, so send every detail to the owner
    await notifyOwner(
      "ORDER NOT SAVED TO THE SHEET - please add it by hand\n\n" + describeOrder(order) + stockNote
    );

    return { saved: false, problem: "a system error happened", needs_owner: true };
  }

  db.markNow(duplicateKey);

  // Tell your brother about the new order (this never throws, see notify.js)
  await notifyOwner("NEW ORDER\n\n" + describeOrder(order));

  // Stock alerts
  if (stockProblem) {
    await notifyOwner(
      `STOCK NOT UPDATED\n\n${product.name} x ${quantity}: the Stock column could not be reduced (${stockProblem}). ` +
        `Please update it by hand.`
    );
  } else if (stockWasReduced) {
    try {
      const settings = await getSettings();
      const left = stockResult.after;
      const alertKey = `lowstock|${product.name}`;

      // Warn when stock is low or gone, but at most once every 12 hours per product
      if (left <= settings.lowStockAlert && !db.recentlyDone(alertKey, 12 * 60 * 60 * 1000)) {
        db.markNow(alertKey);
        await notifyOwner(
          (left === 0 ? "OUT OF STOCK" : "LOW STOCK") + `\n\n${product.name}: ${left} left after order ${orderId}.`
        );
      }
    } catch (error) {
      console.error("Could not check the low-stock alert:", error.message);
    }
  }

  return {
    saved: true,
    order_id: orderId,
    product: product.name,
    quantity: quantity,
    unit_price_rs: unitPrice,
    delivery_fee_rs: product.deliveryFee,
    total_rs: total,
    delivery_days: product.deliveryDays,
  };
}

module.exports = { placeOrder };
