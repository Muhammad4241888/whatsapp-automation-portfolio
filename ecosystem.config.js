// ecosystem.config.js
// The settings for "pm2", the program that keeps the bot running on the server:
// it starts the bot, restarts it if it crashes, and starts it again after a reboot.
//
// Start it with:   pm2 start ecosystem.config.js
// See the logs:    pm2 logs shop-bot
// Restart it:      pm2 restart shop-bot

module.exports = {
  apps: [
    {
      name: "shop-bot",
      script: "server.js",

      // Restart the bot if it ever uses far too much memory
      max_memory_restart: "300M",

      // If it keeps crashing, wait 3 seconds between restarts instead of spinning
      restart_delay: 3000,
    },

    // ---- A SECOND CLIENT on the same server (remove the // to use it) ----
    // Each client gets its own settings file, its own port and its own memory file.
    // The code stays the same. See DEPLOY.md, "Several clients on one server".
    //
    // {
    //   name: "client2-bot",
    //   script: "server.js",
    //   node_args: "--env-file=clients/client2.env",  // that file sets PORT=3001, DB_PATH=data/client2.db ...
    //   max_memory_restart: "300M",
    //   restart_delay: 3000,
    // },
  ],
};
