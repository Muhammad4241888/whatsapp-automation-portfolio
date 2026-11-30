# Docker deployment guide (this replaces the pm2 parts of DEPLOY.md)

Go in order. Each part ends with a **Check**. Do not start the next part until the check passes.
If a step fails, copy the **exact** error text and ask for help. Do not guess.

Words in CAPITALS (like `SERVER_IP`) are things you replace with your own values.

---

## The idea in one picture

Docker puts the bot, Node.js and everything it needs into one sealed **box** (an "image").
The same box runs on your PC, on Oracle, or on any paid server, so moving the bot is easy.

```
Server
 └─ Docker
     ├─ box "bot"   ← your code + Node 24      (settings come from .env, kept OUTSIDE the box)
     │     └─ /data  ← the bot's memory file   (kept OUTSIDE the box, so it survives rebuilds)
     └─ box "caddy" ← gives the bot an HTTPS address (optional)
```

What stays on the server, outside the box: `.env`, `google-key.json`, and the memory volume.
What is inside the box: only the code. Secrets are never baked into it.

---

# Part A: Register the new SIM as the bot's real number

**You can do this today, with your current setup** (bot on your PC, Cloudflare quick tunnel).
It does not need Docker or a server. Doing it first means that if something goes wrong later,
you know it is not the number.

### A1. Prepare the SIM

1. Put the SIM in a phone and check that it **receives SMS and calls**.
2. The number must **never have been used on WhatsApp** or WhatsApp Business. Do not install WhatsApp on it.
   (If it was used before, delete that WhatsApp account first. This deletes that account's groups and chats.)
3. Keep the SIM **active**. Pakistani SIMs can be deactivated if unused or without balance, and you may
   need a code sent to it again later.

### A2. Add it in Meta

1. developers.facebook.com, open your app, then **WhatsApp**, then **API Setup**.
2. In the **From** box choose **Add phone number**. If you cannot find it, use **WhatsApp Manager**
   (business.facebook.com), then **Account tools**, then **Phone numbers**.
3. Enter your business name and the **display name** (the shop's real name). Meta reviews display names,
   so use a real shop name and expect it to take some time to be approved.
4. Enter the number and choose **SMS** (or voice call). Type the code you receive.
5. If Meta asks you to set a **6-digit PIN**, choose one and **write it down**. You need it later to change or remove the number.
6. If Meta asks for a payment method or business details, follow what the screen asks and tell me what it says.

Meta changes its screens often. If a button has another name, look for "Add phone number".

### A3. Point the bot to the new number

1. In **API Setup**, select the new number and copy its **Phone number ID** (this is the ID, not the phone number).
2. In `.env`, change `PHONE_NUMBER_ID=` to that ID.
3. Check that your **System User token** has your WhatsApp account as an asset with full control (otherwise sending fails).
4. Restart `node server.js`.

**Do not skip this: subscribe your app to the number's WhatsApp account.**
Subscribing to the `messages` field in Configuration is **not enough**. The app must also be subscribed to the
**WhatsApp Business Account that holds the number**. If it is not, Meta sends nothing, the bot's terminal stays silent,
and every other check (tunnel, callback URL, token) looks perfect. Check it in PowerShell:

```
$token = (Get-Content .env | Where-Object { $_ -like "WHATSAPP_TOKEN=*" }) -replace "WHATSAPP_TOKEN=",""
$waba = "PASTE_THE_WHATSAPP_BUSINESS_ACCOUNT_ID"
Invoke-RestMethod -Uri "https://graph.facebook.com/v21.0/$waba/subscribed_apps" -Headers @{Authorization="Bearer $token"}
```

(The account ID is shown in **API Setup** when the new number is selected under **From**.)
If the list is **empty**, subscribe your app:

```
Invoke-RestMethod -Method Post -Uri "https://graph.facebook.com/v21.0/$waba/subscribed_apps" -Headers @{Authorization="Bearer $token"}
```

It must print `success True`. Run the first command again to confirm your app is listed.

### A4. Test

1. From a **different phone**, send a message to the new number.
2. Watch the server terminal. You should see `Message from ...` and get a reply.
3. If the app is still in **Development** mode, only people with a role in your app may be able to message it.
   To open it to everyone, switch the app to **Live** (the toggle at the top of the app dashboard). Meta may ask for a
   privacy policy address and an app category first. Tell me what it asks.

**Check:** a phone that is not on any Meta list can message the new number and gets an answer.

Never put this SIM back into the normal WhatsApp app. The number now belongs to the Cloud API.

---

# Part A2: Check your setup with the doctor (2 minutes)

`doctor.js` tests everything the bot depends on, using your real accounts, and tells you **exactly how to fix** what is wrong.
It catches every mistake we met while building this project: an expired token, a wrong phone number ID,
**an app that is not subscribed to the number's WhatsApp account (the bot then receives nothing)**,
a retired Gemini model, a misspelled sheet column (like `Delivery` instead of `DeliveryFee`), a missing Orders tab.

1. Add one optional line to `.env`: `WABA_ID=` and the **WhatsApp Business Account ID**
   (API Setup shows it when your number is selected under **From**). With it, the doctor can check the webhook subscription.
2. Run it in the project folder:

```
node doctor.js
```

3. Read it from the top. Every line starts with `PASS`, `WARN` or `FAIL`, and a failure is followed by **how to fix it**.
   Fix every `FAIL`, and read every `WARN`. Run it again until it says `0 FAILED`.

Extra checks, when you need them:

| Command | What it adds |
|---|---|
| `node doctor.js --send-test` | Sends a test alert to your email and ntfy |
| `node doctor.js --write-test "Watch"` | **A live test of the stock change.** It takes 1 item of that product out of stock and puts it back. Use a real product name from your sheet. If it ever says **ONE LOWER**, correct that Stock number by hand |
| `node doctor.js --url https://YOUR-ADDRESS` | Checks that your public address reaches the bot and that the verify token matches (use it after the server is running) |

On the server, run it inside the box: `docker compose exec -T bot node doctor.js --url https://YOUR-ADDRESS`

**Check:** `0 FAILED`. Do this before anything else, and again for every new client.

---

# Part B: Try the Docker box on your own PC (recommended)

This proves the box works **before** you spend time on a server. Skip it only if Docker Desktop will not install on your PC.

1. Install **Docker Desktop** for Windows (it needs virtualization turned on, and it installs WSL2 if needed). Restart if it asks.
2. Open PowerShell and check:

```
docker --version
docker compose version
```

3. In the project folder, make sure these exist: `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `package.json`, `package-lock.json`, `.env` and `google-key.json`.
4. Build the box (the first time takes a few minutes, and it **runs all the tests** while building):

```
docker compose build
```

**Check:** it ends without an error. If a test fails, the build stops on purpose. Paste the error here.

5. Stop your normal `node server.js` (the port must be free), then start the box:

```
docker compose up -d
docker compose ps
docker compose logs -f bot
```

**Check:** `docker compose ps` shows the bot as `healthy` after about 30 seconds, and the logs show `Bot server running on port 3000`.
Press `Ctrl+C` to leave the logs (the bot keeps running).

6. In your browser open `http://localhost:3000/health`. It must show `ok`.
7. Start the Cloudflare quick tunnel as before and send a WhatsApp message. It works the same, but now from inside the box.
8. Stop the box when you are done: `docker compose down` (your memory volume stays).

---

# Part C: The free Oracle server

**Read this first.** Oracle's free tier is free, but it has strings:

- It needs a **card for identity verification**. Some sources say virtual or prepaid cards are not accepted.
- Free machines often fail to create with **"Out of host capacity"**. Retrying later, or another availability domain, may help.
- You choose a **home region** when you sign up, and **it cannot be changed later**.
- Oracle can **reclaim a free machine that stays idle** (low CPU for 7 days). A quiet chatbot looks idle. Keep an eye on it.
- The free allowance has reportedly been reduced. Check Oracle's current free tier page.

If any of these stops you, do not fight it. **Everything in this guide works the same on any cheap paid server**
(skip Part C and use that server instead).

### C1. Create the account and the server

1. Sign up at **oracle.com/cloud/free** and choose your home region carefully.
2. Create a **Compute instance** with the **Always Free** label:
   - Image: **Ubuntu 24.04** (or 22.04)
   - Shape: either the small **AMD "Micro"** (1 GB memory) or an **Ampere (Arm)** one if you can get it. The bot's box runs on both.
   - Download the **SSH key** it offers and keep it safe. You cannot download it again.
3. Note the server's **public IP address**.
4. Connect (PowerShell). Oracle's Ubuntu user is called `ubuntu`:

```
ssh -i C:\path\to\your-key.key ubuntu@SERVER_IP
```

**Check:** you see a prompt like `ubuntu@something:~$`.

### C2. A little extra memory (important on the 1 GB machine)

Building the box on 1 GB of memory can run out of memory. Add a swap file once:

```
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

**Check:** `free -h` shows about 2 GB next to "Swap".

### C3. Update the server and install Docker

```
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

Now **log out and log in again** (type `exit`, then connect again), so the new group applies. Then:

```
docker --version
docker compose version
docker run --rm hello-world
```

**Check:** `hello-world` prints a "Hello from Docker!" message.

---

# Part D: Put the bot on the server

### D1. Send the code (from your PC)

In PowerShell, inside the project folder. This leaves out your secrets and the junk:

```
tar --exclude=node_modules --exclude=.env --exclude=google-key.json --exclude=bot.db --exclude=bot.db-wal --exclude=bot.db-shm --exclude=orders-backup.jsonl --exclude=bot.tgz --exclude=*.zip -czf bot.tgz *
scp -i C:\path\to\your-key.key bot.tgz ubuntu@SERVER_IP:~/
scp -i C:\path\to\your-key.key google-key.json ubuntu@SERVER_IP:~/
```

On the server:

```
mkdir -p ~/shop-bot
tar -xzf ~/bot.tgz -C ~/shop-bot
mv ~/google-key.json ~/shop-bot/
cd ~/shop-bot
ls
```

**Check:** `ls` shows `Dockerfile`, `docker-compose.yml`, `package.json`, `server.js` and `google-key.json`.
**The `google-key.json` file must exist before you start Docker.** If it does not, Docker creates an empty folder with that name and the bot cannot start.

### D2. The settings file

```
cd ~/shop-bot
cp .env.example .env
nano .env
```

Fill in every value (the file explains each one). Use your **permanent System User token** and the **new number's Phone number ID**.
Save with `Ctrl+O`, `Enter`, then leave with `Ctrl+X`. Then lock the secrets:

```
chmod 600 .env google-key.json
```

### D3. Build and start

```
cd ~/shop-bot
docker compose up -d --build
docker compose ps
docker compose logs -f bot
```

The first build takes a few minutes (and runs the tests). **Check:** `docker compose ps` shows `healthy`,
and the logs say `Bot server running on port 3000`. Press `Ctrl+C` to leave the logs.

```
curl http://127.0.0.1:3000/health
```

It prints `ok`. The bot now survives crashes and server reboots (`restart: unless-stopped`).

Then run the doctor inside the box (it needs `WABA_ID` in `.env`, see Part A2):

```
docker compose exec -T bot node doctor.js
```

---

# Part E: A permanent HTTPS address

Meta only talks to an `https://` address. Pick ONE way.

### Way 1 (free): DuckDNS and Caddy

1. At **duckdns.org**, log in and create a name, for example `danishshop`, pointing to your server's IP. You get `danishshop.duckdns.org`.
2. Open ports **80 and 443**. On Oracle this means adding **ingress rules** for TCP 80 and 443 in your instance's network
   (Virtual Cloud Network, then Security List) in the Oracle console. If the address does not open from outside after this,
   Oracle's firewall is the usual reason: tell me exactly what you see and we will fix it.
3. In `~/shop-bot/.env`, add:

```
DOMAIN=danishshop.duckdns.org
```

4. Start the bot together with Caddy:

```
cd ~/shop-bot
docker compose --profile https up -d
docker compose logs caddy
```

Caddy gets the HTTPS certificate by itself. **Check:** in a browser, `https://danishshop.duckdns.org/health` shows `ok` with a padlock.
From now on, start with `docker compose --profile https up -d` (always include `--profile https`).

### Way 2: your own domain with a Cloudflare Tunnel

Costs a yearly domain fee, but you never open any port (no Oracle firewall trouble), and it looks professional for clients.
Ask me for the exact steps when you choose it, because Cloudflare's screens change.

---

# Part F: Tell Meta the permanent address (the last time)

1. Meta dashboard, your app, **WhatsApp**, **Configuration**, **Webhook**, **Edit**.
2. **Callback URL:** `https://YOUR-ADDRESS/webhook`. **Verify token:** the same as `VERIFY_TOKEN` in `.env`.
3. **Verify and save.** In `docker compose logs -f bot` you see `Webhook verified by Meta`.
4. Confirm **messages** is subscribed under Webhook fields.
5. Send a WhatsApp message from a phone. You get a reply.
6. Now you can stop the Cloudflare quick tunnel on your PC, and the bot on your PC. **Only one place may run the bot**, or the two will fight for the messages.

---

# Part G: Every day

| I want to | Command (inside `~/shop-bot`) |
|---|---|
| See if it is running | `docker compose ps` |
| Watch the logs | `docker compose logs -f bot` (leave with `Ctrl+C`) |
| Restart the bot | `docker compose restart bot` |
| Stop everything (data is kept) | `docker compose down` |
| Change a setting in `.env` | edit `.env`, then `docker compose up -d` |
| Update the bot's code | Part H |

### Monitoring

Make a free account at **uptimerobot.com** and add an HTTP(s) monitor for `https://YOUR-ADDRESS/health`, every 5 minutes,
with your email as the alert. You then hear when the bot or the server is down.

---

# Part H: Updating the bot

On your PC, after changing code and passing `node run-tests.js`, make the archive and send it (same two commands as D1, without `google-key.json`). On the server:

```
cd ~/shop-bot
tar -xzf ~/bot.tgz
docker compose up -d --build
docker compose logs --tail 30 bot
```

Your `.env`, `google-key.json` and the memory volume are not touched. **If a test fails during the build, the old version keeps running**
and nothing breaks.

---

# Part I: Backups

The orders live in your Google Sheet (Google keeps it safe). The bot's memory file holds chat history,
bargaining progress and message counts. To save a safe copy every night:

```
crontab -e
```

(choose `nano` if asked) and add this line at the bottom:

```
30 3 * * * cd /home/ubuntu/shop-bot && docker compose exec -T bot node backup.js >> /home/ubuntu/backup.log 2>&1
```

Copies are kept for 14 days inside the memory volume. To copy them to your PC, run on the server:

```
cd ~/shop-bot
docker compose cp bot:/data/backups ./backups-copy
```

then download that folder with `scp`. To test a backup right now: `docker compose exec -T bot node backup.js`.

---

# Part J: Several clients on one server (later)

Each client gets **their own folder** with their own `.env`, `google-key.json` (or a shared copy), memory volume and port:

```
~/clients/danish/   (.env has HOST_PORT=3000)
~/clients/client2/  (.env has HOST_PORT=3001)
```

Docker keeps each folder's volume separate. Start each from its own folder. For HTTPS, run **one** Caddy for the whole server that
sends each address to the right port. We design that when you have a second client.

---

# Part K: The testing week (free server)

The goal of the week is to find what is wrong while the stakes are small. You are looking for wrong prices, lost orders,
awkward replies and downtime.

### Day 0: start
- Deploy (Parts C to F), then run `docker compose exec -T bot node doctor.js --url https://YOUR-ADDRESS` and expect `0 FAILED`.
- Start the UptimeRobot monitor (Part G).
- Ask 3 to 5 friends, and your brother, to **behave like real customers**. Give them this list:

| Ask them to try |
|---|
| Ask a price in Roman Urdu, then in English |
| Bargain hard: lowball, repeat "last price", then accept |
| Place a full order, then another order for the same product |
| Order more than what is in stock |
| Change their mind halfway through an order |
| Send a photo or a voice note |
| Ask something that is not in your sheet (return policy, a product you do not sell) |
| Be rude or impatient, or write "I want to talk to the owner" |
| Send two or three quick messages in a row |

### Every day (10 minutes)

| Do | How |
|---|---|
| Is it up? | `docker compose ps` shows `healthy`. UptimeRobot has sent no email |
| Numbers | Send `/stats` and `/stock` from the owner's phone |
| Problems in the logs | `docker compose logs --since 24h bot \| grep -iE "error\|failed\|rejected\|LLM failed"` |
| Read the real chats | `docker compose exec -T bot node export-chats.js 1`, then `docker compose cp bot:/data/exports ./exports-copy` and download it with `scp`. Read it. **It holds customers' private messages: keep it to yourself and delete it afterwards** |
| Orders | Compare the Orders tab with the alerts you received. Did every order arrive? Did the Stock numbers go down? |

### Keep a problem log

For every problem write one line: **what the customer said, what the bot did, what it should have done.** Then label the fix:

| The fix is in | Examples |
|---|---|
| **The sheet** (no code) | A missing keyword (customers write "ghari" for watch), a wrong price, ShopName, payment methods |
| **Settings tab** | Greeting, bargaining steps (`BargainSteps`), bulk threshold |
| **The prompt** in `llm.js` | Tone, "answer shorter", how to handle a rude customer |
| **Code** | A bug, a new command |

After any code change: `node run-tests.js`, then update the server (Part H).

### Watch the free tiers
- **Oracle** may reclaim an idle free machine. If the bot stops and the machine is gone or stopped, move to a cheap paid server. The same files work.
- **Gemini's free limit**: if friends chat heavily, the bot falls back to simple keyword replies (`LLM failed` in the logs). That is a sign you need the paid tier before real clients.
- **Meta messages**: `/stats` shows how many messages the bot sent this month.

### After the week: decide
Good enough for your brother's shop if: **no wrong prices, no lost orders, stock correct, answers within a few seconds, and the fallback is rare.**
For paying clients, move to a paid server and the paid AI tier first.
Before real customers arrive, delete the test chats: `docker compose down`, remove the memory volume (its name ends in `bot-data`) with `docker volume rm`, then `docker compose up -d`.

---

# Go-live checklist

- [ ] The new SIM works, and is registered; `PHONE_NUMBER_ID` is its ID
- [ ] A phone with no role in your Meta app can message it and gets a reply (app is Live)
- [ ] `docker compose ps` shows `healthy`; `docker compose logs` shows no errors
- [ ] `https://YOUR-ADDRESS/health` shows `ok`
- [ ] Meta webhook verified, **messages** subscribed, permanent token and `APP_SECRET` in `.env`
- [ ] `OWNER_NUMBERS` is set; `/stats` works from the owner's phone
- [ ] One real test order: stock went down in the sheet, the owner got the alert
- [ ] UptimeRobot is watching `/health`
- [ ] The nightly backup ran (`cat ~/backup.log`)
- [ ] The bot is **not** also running on your PC
- [ ] Test chats removed: `docker compose down`, `docker volume rm` the memory volume (name ends in `bot-data`), then `docker compose up -d`
