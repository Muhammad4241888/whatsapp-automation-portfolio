// notify-test.js
// Sends one test alert through every channel set up in .env.
// Run it with:  node notify-test.js
// Check your email and the ntfy app. Any problem is printed here.

require("dotenv").config();
const { notifyOwner } = require("./notify");

notifyOwner("TEST ALERT\n\nIf you can read this, alerts work.\nChat link example: https://wa.me/923001234567")
  .then(() => console.log("Finished. Check your email and the ntfy app."));
