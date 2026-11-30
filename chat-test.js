// chat-test.js
// Chat with the LLM bot right in the terminal, pretending to be a customer.
// No WhatsApp, no tunnel and no tokens needed.
// Run it with:  node chat-test.js

require("dotenv").config();
const readline = require("readline");
const { askLLM } = require("./llm");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

function nextMessage() {
  rl.question("You: ", async (text) => {
    if (text.trim().toLowerCase() === "exit") {
      rl.close();
      return;
    }

    try {
      // A fake WhatsApp number. Orders use it as the phone number,
      // so it must look like a real one.
      const reply = await askLLM("923001234567", text);
      console.log("Bot:", reply, "\n");
    } catch (error) {
      console.error("Error:", error.message, "\n");
    }

    nextMessage(); // wait for the next message
  });
}

console.log('Chat with the bot. Type "exit" to stop.\n');
nextMessage();
