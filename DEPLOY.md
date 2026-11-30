# Deploying the WhatsApp bot on a server

This guide puts ONE client's bot on a small Linux server, so it runs day and night
without your laptop and without the temporary tunnel.

Go through the parts in order. Do not skip the checks at the end of each part.

Commands in a grey box are typed in a terminal. Lines that start with `#` are notes,
not commands. Words in CAPITALS (like `SERVER_IP`) are things you replace with your own.

---

## Part 0: What you need before you start

| Item | Notes |
|---|---|
| A server (VPS) | Ubuntu 24.04, 1 GB of memory is enough for one or two shops |
| A way to pay for it | Most hosts need an international card. Many Pakistani virtual cards work, but check before you buy |
| The project folder on your PC | The one you have been working in |
| Your `.env` file and `google-key.json` | Real values. Never upload them to GitHub |
| A web address for the bot | Part 7 gives two ways, one of them free |
| 1 to 2 hours | Mostly waiting for installs |

Before you leave your PC, run the tests once:

```
node run-tests.js
```

It must end with `Everything is fine`. If it does not, fix that first.

---

## Part 1: Get the server

1. Create a server at your chosen host: **Ubuntu 24.04**, the smallest size that has at least 1 GB of memory.
2. Choose to log in with an **SSH key** if the host offers it (safer than a password). If you only get a password, that works too.
3. Write down the server's **IP address**.
4. From your PC, open PowerShell and connect (Windows 10 and 11 have this built in):

```
ssh root@SERVER_IP
```

If it asks "Are you sure you want to continue connecting?", type `yes`.

**Check:** you see a prompt like `root@something:~#`.

---

## Part 2: First-time server setup (about 10 minutes)

You are now on the server. Update it and create a normal user, so the bot does not run as the all-powerful `root`.

```
apt update && apt upgrade -y
adduser bot
usermod -aG sudo bot
rsync --archive --chown=bot:bot ~/.ssh /home/bot
```

`adduser` asks for a password and some details. Choose a strong password, and press Enter for the other questions.

Turn on the firewall. **Do the first line before the last one**, or you lock yourself out:

```
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw enable
```

(If you will use a Cloudflare Tunnel in Part 7, you only need `ufw allow OpenSSH`.)

Now leave and log in again as the new user:

```
exit
ssh bot@SERVER_IP
```

**Check:** the prompt says `bot@something:~$`.

---

## Part 3: Install Node.js, pm2 and the tools

```
sudo apt install -y curl git sqlite3
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
```

**Check:**

```
node --version
```

It must show `v22` or higher (the bot's memory uses a feature that older versions do not have).
If it shows an older number, tell me before going on.

---

## Part 4: Put the code on the server

You need the code on the server, **without** your secrets and without `node_modules`.

**On your PC** (PowerShell, inside the project folder):

```
tar --exclude=node_modules --exclude=.env --exclude=google-key.json --exclude=bot.db --exclude=bot.db-wal --exclude=bot.db-shm --exclude=orders-backup.jsonl -czf bot.tgz *
scp bot.tgz bot@SERVER_IP:~/
```

**On the server:**

```
mkdir -p ~/shop-bot
tar -xzf ~/bot.tgz -C ~/shop-bot
cd ~/shop-bot
ls
```

**Check:** you see `server.js`, `bot.js`, `ecosystem.config.js` and the other files.

> Later, when you have several clients, a private GitHub repository is neater
> (`git clone`, then `git pull` to update). For the first client, this is simpler.

---

## Part 5: Put the secrets on the server

**1. The `.env` file.** On the server, inside `~/shop-bot`:

```
cp .env.example .env
nano .env
```

Fill in every value (the file explains each one). Save with `Ctrl+O`, `Enter`, then exit with `Ctrl+X`.

**2. The Google key.** On your PC, in the project folder:

```
scp google-key.json bot@SERVER_IP:~/shop-bot/
```

**3. Lock the secrets so only the `bot` user can read them.** On the server:

```
chmod 600 ~/shop-bot/.env ~/shop-bot/google-key.json
```

**Check:** `ls -la ~/shop-bot` shows `-rw-------` next to both files.

---

## Part 6: Install, test and run

```
cd ~/shop-bot
npm install express dotenv google-spreadsheet google-auth-library @google/genai nodemailer
node run-tests.js
```

The tests must say `Everything is fine`.

Now a first run, in the foreground, to see the messages:

```
node server.js
```

You should see `Bot server running on port 3000`. If settings are missing it tells you exactly which.
Press `Ctrl+C` to stop it, then start it properly with pm2, which restarts it if it crashes and starts it again after a reboot:

```
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

`pm2 startup` prints a long command that starts with `sudo env PATH=...`. **Copy that whole line and run it**, then run `pm2 save` once more.

Useful pm2 commands:

| Command | What it does |
|---|---|
| `pm2 status` | Is the bot running? |
| `pm2 logs shop-bot` | Watch what the bot prints (like your old terminal) |
| `pm2 restart shop-bot` | Restart after changing `.env` or the code |

**Check:**

```
curl http://localhost:3000/health
```

It prints `ok`.

---

## Part 7: Give the bot a permanent web address (HTTPS)

Meta only talks to a public address that starts with `https://`. Pick ONE way.

### Way A: free, using DuckDNS and Caddy

1. Go to **duckdns.org**, log in, and create a name, for example `danishshop`. Point it to your **server's IP**. You get `danishshop.duckdns.org`.
2. On the server, install **Caddy** by following the "Debian, Ubuntu" instructions on Caddy's official install page (caddyserver.com/docs/install).
3. Replace Caddy's settings file with this (use your own name):

```
sudo nano /etc/caddy/Caddyfile
```

```
danishshop.duckdns.org {
    reverse_proxy localhost:3000
}
```

4. Apply it:

```
sudo systemctl reload caddy
```

Caddy gets and renews the HTTPS certificate by itself. Ports 80 and 443 must be open (Part 2).

### Way B: your own domain with a Cloudflare Tunnel

Costs a yearly domain fee, but it is the most professional for clients, and you never open any port.

1. Buy a domain and add it to a free Cloudflare account (Cloudflare shows how to change the domain's nameservers).
2. Install `cloudflared` on the server using Cloudflare's current instructions for Ubuntu.
3. Run these, one by one, and follow what each prints:

```
cloudflared tunnel login
cloudflared tunnel create shop-bot
cloudflared tunnel route dns shop-bot bot.YOURDOMAIN.com
```

4. Create the tunnel's settings file (use the ID that `create` printed):

```
sudo mkdir -p /etc/cloudflared
sudo nano /etc/cloudflared/config.yml
```

```
tunnel: TUNNEL_ID
credentials-file: /home/bot/.cloudflared/TUNNEL_ID.json
ingress:
  - hostname: bot.YOURDOMAIN.com
    service: http://localhost:3000
  - service: http_status:404
```

5. Start it as a service that survives reboots:

```
sudo cloudflared service install
```

Cloudflare changes its commands from time to time. If a step fails, check Cloudflare's current "Create a locally-managed tunnel" guide.

### Check (for both ways)

In a browser on your PC open:

```
https://YOUR-ADDRESS/health
```

It must show `ok` with a padlock.

---

## Part 8: Tell Meta the permanent address

1. Meta developer dashboard, then your app, then **WhatsApp**, then **Configuration**, then **Webhook**, then **Edit**.
2. **Callback URL:** `https://YOUR-ADDRESS/webhook`
3. **Verify token:** the same as `VERIFY_TOKEN` in the server's `.env`.
4. Click **Verify and save**. In `pm2 logs shop-bot` you see `Webhook verified by Meta`.
5. Under **Webhook fields**, confirm **messages** is subscribed.
6. Check that the server's `.env` has the **permanent System User token** (not the 24-hour one) and the correct `APP_SECRET`.

**Check:** send a WhatsApp message to the bot's number and watch `pm2 logs shop-bot`. This is the last time you ever update the callback URL.

---

## Part 9: Make sure you hear when it breaks

The bot has a page, `/health`, that answers `ok` when it is alive.

1. Make a free account at **uptimerobot.com**.
2. Add a monitor of type "HTTP(s)", with the address `https://YOUR-ADDRESS/health`, checked every 5 minutes.
3. Add your email (and your client's) as the alert contact.

If the server or the bot is down, you get an email within minutes.

---

## Part 10: Backups

The orders live in the Google Sheet, which Google keeps safe. The bot's memory file `bot.db`
(chat history, bargaining progress, message counts) is worth saving too. Copying the file while the bot runs
can give a broken copy, so use the safe way, once a day:

```
mkdir -p ~/backups
crontab -e
```

(Choose `nano` if it asks.) Add this line at the bottom, then save:

```
30 3 * * * sqlite3 /home/bot/shop-bot/bot.db ".backup '/home/bot/backups/bot-$(date +\%F).db'" && find /home/bot/backups -name "bot-*.db" -mtime +14 -delete
```

This saves a copy every night at 3:30 and deletes copies older than 14 days.
Now and then, copy the `backups` folder to your own PC with `scp`.

---

## Part 11: Updating the bot later

On your PC, after changing code and running `node run-tests.js`:

```
tar --exclude=node_modules --exclude=.env --exclude=google-key.json --exclude=bot.db --exclude=bot.db-wal --exclude=bot.db-shm --exclude=orders-backup.jsonl -czf bot.tgz *
scp bot.tgz bot@SERVER_IP:~/
```

On the server:

```
cd ~/shop-bot
tar -xzf ~/bot.tgz
pm2 restart shop-bot
pm2 logs shop-bot --lines 30
```

The `.env`, the key file and `bot.db` are not in the archive, so they are never overwritten.
If you added a new package, run `npm install` before restarting.

---

## Part 12: Several clients on one server (later)

Each client needs their own copy of the settings, their own port and their own memory file. The code stays the same.

1. Make a folder `clients/` and, for each client, a file such as `clients/client2.env`. Copy `.env.example` and set at least:

```
PORT=3001
DB_PATH=data/client2.db
ORDERS_BACKUP_PATH=data/client2-orders.jsonl
```

   (plus that client's own WhatsApp token, phone number ID, app secret, sheet ID and alert contacts)

2. Add a second block to `ecosystem.config.js` (an example is already in the file, commented out) with
   `node_args: "--env-file=clients/client2.env"`.
3. Add a second address for that client (Caddy: another block pointing to port 3001).
4. In that client's Meta app, set the callback URL to their address.
5. `pm2 start ecosystem.config.js`, then `pm2 save`.

All clients may share one `google-key.json`. Each client shares **their own sheet** with the robot's email.

---

## Go-live checklist

- [ ] `node run-tests.js` passes
- [ ] Server has Node 22 or higher, pm2 shows the bot as `online`
- [ ] `pm2 startup` and `pm2 save` were done (the bot comes back after a reboot)
- [ ] `https://YOUR-ADDRESS/health` shows `ok`
- [ ] Meta webhook verified, **messages** subscribed, permanent token and `APP_SECRET` in `.env`
- [ ] The real WhatsApp number is registered and `PHONE_NUMBER_ID` is its ID
- [ ] Products, Orders and Settings tabs filled in, robot email is **Editor**
- [ ] One real test order placed: the stock went down and the owner got the alert
- [ ] `OWNER_NUMBERS` is set, and `/stats` works from the owner's phone
- [ ] UptimeRobot monitor is active
- [ ] The nightly backup runs (check `~/backups` the next morning)
- [ ] Test chats are deleted: stop the bot, delete `bot.db`, start it again
