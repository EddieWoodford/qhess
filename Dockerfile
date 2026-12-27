# The Qhess server in a container: the page, and multiplayer over a websocket at /ws.
# On this computer: docker compose up --build   (see compose.yaml). Hosted: Railway builds this file (README, "Online").
# The Node.js major version in .nvmrc
FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production QHESS_NO_BROWSER=1 PORT=8000

# The packages first, so a change to the game's files doesn't reinstall them. Only the "dependencies" are needed to run.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Everything else not in .dockerignore, read-only to the user the server runs as
COPY . .
USER node

EXPOSE 8000
CMD ["node", "server/server.js"]
