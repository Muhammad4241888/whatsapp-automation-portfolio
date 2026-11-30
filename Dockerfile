# Dockerfile
# The recipe for the bot's "box" (a container image). The box holds Node.js and
# the bot's code, so it runs the same way on your PC, on Oracle, or on any server.
#
# Build it:  docker compose build

# Node 24: the bot needs Node 22 or newer (its memory uses the built-in SQLite).
# "slim" is a small version. This image exists for both normal (x86) and Arm servers,
# which matters because Oracle's free servers can be either.
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production

# 1. Install the packages first. Docker remembers this step, so rebuilding after a
#    code change is fast (the packages are only re-installed when package.json changes).
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

# 2. Copy the bot's code (the .dockerignore file keeps your secrets OUT of the box)
COPY . .

# 3. Run the tests while building. If a test fails, the build stops, so a broken
#    version can never be started by accident. (Delete this line if you do not want it.)
RUN node --no-warnings run-tests.js

# 4. The bot's memory lives in /data, which is kept outside the box (see docker-compose.yml),
#    so rebuilding or restarting never erases it.
RUN mkdir -p /data && chown node:node /data

# Run as the normal "node" user, not as the all-powerful root
USER node

EXPOSE 3000

# "--no-warnings" hides Node's harmless "SQLite is experimental" line
CMD ["node", "--no-warnings", "server.js"]
