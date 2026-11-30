// backup.js
// Makes a safe copy of the bot's memory file (bot.db) and deletes old copies.
//
// Why not just copy the file? While the bot is running, a plain copy can be
// broken (half-written). "VACUUM INTO" asks SQLite itself to write a complete,
// consistent copy, even while the bot is running.
//
// Run it with:   node backup.js
// In Docker:     docker compose exec -T bot node backup.js

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

// dbPath:   the live memory file
// folder:   where the copies go
// keepDays: copies older than this are deleted
function runBackup(dbPath, folder, keepDays = 14) {
  fs.mkdirSync(folder, { recursive: true });

  // A name like bot-2026-11-05.db (running it twice in a day replaces that day's copy)
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(folder, `bot-${today}.db`);
  if (fs.existsSync(target)) fs.unlinkSync(target);

  const db = new DatabaseSync(dbPath);
  try {
    // The path is put inside quotes for SQL, so any quote in it is doubled
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }

  // Delete copies that are too old
  const limit = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  let deleted = 0;
  for (const name of fs.readdirSync(folder)) {
    if (!/^bot-\d{4}-\d{2}-\d{2}\.db$/.test(name)) continue; // only touch our own copies
    const full = path.join(folder, name);
    if (fs.statSync(full).mtimeMs < limit) {
      fs.unlinkSync(full);
      deleted++;
    }
  }

  return { target, deleted };
}

module.exports = { runBackup };

// When started directly (node backup.js), use the same settings as the bot
if (require.main === module) {
  const dbPath = process.env.DB_PATH || "bot.db";
  const folder = process.env.BACKUP_DIR || path.join(path.dirname(dbPath), "backups");

  const { target, deleted } = runBackup(dbPath, folder);
  console.log(`Backup saved: ${target}` + (deleted > 0 ? ` (${deleted} old copy/copies deleted)` : ""));
}
