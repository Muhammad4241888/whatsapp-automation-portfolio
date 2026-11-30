# WhatsApp E-commerce Automation

An AI-powered WhatsApp customer-support and order-management system built with Node.js. It connects the WhatsApp Business Cloud API with Google Sheets, Gemini, and SQLite to automate customer conversations and common e-commerce operations.

## Features

- **WhatsApp integration:** Receives and sends messages through the Meta WhatsApp Cloud API.
- **AI-powered conversations:** Uses Google's Gemini API to generate customer responses.
- **Product lookup:** Retrieves product information from Google Sheets.
- **Order management:** Supports order placement and stock reservation/release.
- **Conversation memory:** Stores conversation history and related state in SQLite.
- **Owner controls:** Supports owner commands for pausing, resuming, and checking bot activity.
- **Notifications:** Supports owner alerts through email and ntfy.
- **Operational tools:** Includes health checks, configuration diagnostics, database backup, and chat export utilities.
- **Automated tests:** Includes a test runner covering the registered application test suites.

## Architecture

```text
Customer
   |
   v
Meta WhatsApp Cloud API
   |
   v
Node.js / Express webhook (server.js)
   |
   v
Bot logic (bot.js)
   |
   v
Gemini integration (llm.js)
   |
   +------ Google Sheets (products, settings, orders, stock)
   |
   +------ SQLite (conversation history and state)
   |
   +------ Order management
   |
   +------ Owner notifications (email / ntfy)
   |
   v
WhatsApp response
