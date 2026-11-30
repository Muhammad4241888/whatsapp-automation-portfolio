// llm-test.js
// A tiny stand-alone test. It does NOT touch WhatsApp or the sheet.
// It only checks that your Gemini API key works and the model answers.
// Run it with:  node llm-test.js

require("dotenv").config();
const { GoogleGenAI } = require("@google/genai");

// The key from Google AI Studio, read from your .env file
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// The model name is kept in .env because Google renames and retires models
// from time to time. Changing it later will not need any code change.
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash";

async function main() {
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: "Greet a customer of an online shop in one short friendly sentence, in Roman Urdu.",
  });

  console.log("Model used:", MODEL);
  console.log("Reply:", response.text);
}

main().catch((error) => {
  console.error("LLM test failed:", error.message);
});
