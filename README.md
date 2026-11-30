# WhatsApp E-commerce Automation

An AI-assisted WhatsApp customer-support and order-management application built with Node.js. It connects the Meta WhatsApp Cloud API to Google Sheets, Google's Gemini API, and a local SQLite database to help automate common shop conversations and order workflows.

This repository contains the application source, automated test suites, configuration template, and deployment guides.

## What it does

- **WhatsApp messaging:** Receives webhook events from the Meta WhatsApp Cloud API and sends replies.
- **Customer conversations:** Uses bot logic and Google's Gemini API to respond to customer messages.
- **Product information:** Reads product and shop information from Google Sheets.
- **Orders and stock:** Supports order placement and stock reservation/release workflows.
- **Conversation state:** Stores conversation history and related state in SQLite.
- **Owner controls:** Provides owner commands to pause/resume bot activity and check status/statistics.
- **Notifications:** Supports owner alerts through email and ntfy.
- **Operations and maintenance:** Includes a health endpoint, configuration diagnostics, database backup utilities, and chat export.
- **Tests:** Includes a runner for the registered application test suites.

## Architecture

The following is a high-level view of the main message flow and connected services:

```mermaid
flowchart TD
    C[Customer] <--> W[Meta WhatsApp Cloud API]
    W <--> S[Node.js / Express webhook]
    S <--> B[Bot logic]
    B <--> L[Gemini API]
    B <--> G[Google Sheets]
    B <--> D[(SQLite database)]
    B --> O[Order and stock workflows]
    B --> N[Owner notifications]
    O <--> G
    N --> E[Email / ntfy]
```

## Technology stack

| Area | Technology |
|---|---|
| Runtime | Node.js (22 or newer) |
| Backend | JavaScript, Express |
| Messaging | Meta WhatsApp Cloud API |
| Language model | Google Gemini API via `@google/genai` |
| Product and order data | Google Sheets |
| Local persistence | SQLite |
| Email notifications | Nodemailer |
| Deployment options | Docker Compose or PM2 |

## Repository structure

```text
.
├── server.js                 # Express server and WhatsApp webhook
├── bot.js                    # Conversation and reply logic
├── llm.js                    # Gemini integration
├── sheets.js                 # Google Sheets and stock operations
├── orders.js                 # Order workflows
├── db.js                     # SQLite conversation state
├── owner.js                  # Owner commands
├── notify.js                 # Email and ntfy notifications
├── doctor.js                 # Configuration and integration diagnostics
├── backup.js                 # Database backup utility
├── export-chats.js           # Conversation export utility
├── *-test.js                 # Individual test files
├── run-tests.js              # Registered test-suite runner
├── .env.example              # Environment-variable template
├── Dockerfile
├── docker-compose.yml
├── DEPLOY.md                 # Linux server deployment guide
└── DEPLOY-DOCKER.md          # Docker deployment guide
```

## Requirements

- Node.js 22 or newer and npm.
- A Meta developer app configured for the WhatsApp Cloud API.
- A Google Cloud service account with access to the Google Sheet used by the application.
- A Google Gemini API key.
- Optional: SMTP credentials for email alerts, an ntfy topic for push alerts, and Docker for container deployment.

## Run locally

1. Clone the repository and enter the project directory:

   ```bash
   git clone https://github.com/Muhammad4241888/whatsapp-automation-portfolio.git
   cd whatsapp-automation-portfolio
   ```

2. Install the locked dependencies:

   ```bash
   npm ci
   ```

3. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

   On Windows PowerShell, use `Copy-Item .env.example .env`.

4. Add your Google service-account JSON key to the project directory as `google-key.json`. Share the Google Sheet with the service account's email address and grant it the required access.

5. Edit `.env` and fill in the required values. The template contains comments explaining each variable, including the WhatsApp credentials, Google Sheet ID, Gemini API key, and owner phone numbers.

6. Start the application:

   ```bash
   npm start
   ```

   The Express server listens on the configured port (default: `3000`). The `/health` endpoint can be used for a basic health check. To receive real WhatsApp events, configure the Meta webhook callback to use your publicly reachable HTTPS address ending in `/webhook`, and set the matching verify token.

## Configuration

Configuration is supplied through environment variables. Start with `.env.example`; do not commit your real `.env` file or service-account key.

| Variable | Purpose |
|---|---|
| `VERIFY_TOKEN` | Shared verification value for the Meta webhook setup |
| `WHATSAPP_TOKEN` | Meta access token used to call the WhatsApp API |
| `PHONE_NUMBER_ID` | WhatsApp Cloud API phone-number ID |
| `APP_SECRET` | Meta app secret used to validate incoming webhook requests |
| `SHEET_ID` | Google Sheet ID containing shop data |
| `GEMINI_API_KEY` | Google Gemini API key |
| `GEMINI_MODEL` | Gemini model name configured for the application |
| `OWNER_NUMBERS` | Comma-separated owner WhatsApp numbers, including country code |
| `EMAIL_USER`, `EMAIL_APP_PASSWORD`, `EMAIL_TO` | Optional email notification settings |
| `NTFY_TOPIC` | Optional ntfy notification topic |
| `PORT`, `DB_PATH`, `ORDERS_BACKUP_PATH` | Optional server and local data-path settings |
| `WABA_ID` | Optional WhatsApp Business Account ID used by diagnostics |

See the comments in `.env.example` for details and additional optional settings.

## Tests

Run the registered test suites with:

```bash
npm test
```

The runner executes 10 test files sequentially and reports a summary. In the version published with this repository, the verified run completed **107 checks with no failures**. These are local automated tests; they do not replace end-to-end testing with real Meta, Google, or Gemini accounts.

You can also run the diagnostic utility after configuring the required credentials:

```bash
node doctor.js
```

It checks configured integrations and reports detected setup problems. Some checks require valid external service credentials and network access.

## Deployment

Deployment instructions are maintained separately so the setup steps can be followed in order:

- [Linux server deployment with PM2](DEPLOY.md)
- [Docker deployment with Docker Compose and optional Caddy HTTPS](DEPLOY-DOCKER.md)

The Docker image uses Node.js 24 and runs the registered test suites during the image build. Keep `.env` and `google-key.json` on the host; do not bake credentials into the image.

## Security and privacy

- Never commit `.env`, `google-key.json`, access tokens, database files, backups, or customer exports.
- The repository's ignore rules exclude the local secrets and runtime/customer data listed above. Check the staged files before every commit.
- Use a restricted service account and share only the required Google Sheet with it.
- Treat chat histories, phone numbers, names, and addresses as customer data. Protect exported files and notification channels accordingly.
- Use HTTPS for a publicly reachable Meta webhook.
- Review access tokens and rotate them if they are exposed.

## Current status and limitations

The project source and deployment guides are published, and the registered local test suites have passed. A successful local test run does **not** establish that a production deployment or every live third-party integration is working. Real-account webhook delivery, live order processing, deployment reliability, and operational security still need to be validated in the target environment.

This repository does not currently declare an open-source license. All rights are reserved unless a license is added.
