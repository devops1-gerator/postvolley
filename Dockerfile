# --- build the shadcn/React dashboard into /app/public
FROM node:22-slim AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web ./
# the build must contain the page and the logo, or fail loudly (a missing logo once slipped through unnoticed)
RUN npx vite build --outDir /public --emptyOutDir && test -s /public/index.html && test -s /public/logo.png

# --- the tests. Not part of the normal build (nothing below uses it); CI can run  docker build --target test .
# before deploying, so a failing test stops the release.
FROM node:22-slim AS test
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY src ./src
COPY test ./test
RUN npm test

# --- runtime
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY --from=web /public ./public
ENV NODE_ENV=production DB_PATH=/data/poster.db MEDIA_DIR=/data/media PORT=4100
# Run as the unprivileged "node" user; /data (database + converted images) is the only place it writes.
RUN mkdir -p /data/media && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 4100
HEALTHCHECK CMD node -e "fetch('http://localhost:4100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# The heap cap keeps a runaway process small, so it can never squeeze the other services on a shared server.
CMD ["node", "--max-old-space-size=384", "--no-warnings", "src/server.js"]
