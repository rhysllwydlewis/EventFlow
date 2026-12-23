# Use the exact supported Node 22 release used by local development and CI.
FROM node:22.23.1-alpine

# Install curl for healthcheck. Also pull in the current Alpine OpenSSL and musl
# tools: the pinned node image lags the Alpine repo, and the Supply Chain Evidence
# Trivy gate fails on fixable HIGH/CRITICAL findings (libcrypto3/libssl3 3.5.7-r0,
# CVE-2026-14456, fixed in 3.5.8-r0; musl-utils 1.2.6-r2, CVE-2026-107891, fixed in
# 1.2.6-r3). musl-utils must be named: it depends on the musl library by name only,
# so upgrading musl through curl's dependencies leaves it behind. Upgrading in
# place keeps the node pin. busybox, busybox-binsh and ssl_client are named for the
# same reason (1.37.0-r31; CVE-2026-124747, CVE-2026-140044 and CVE-2026-38754, all
# fixed by 1.37.0-r35).
RUN apk add --no-cache --upgrade curl libcrypto3 libssl3 musl-utils busybox busybox-binsh ssl_client

# Create app directory
WORKDIR /app

# Install production dependencies from the committed lockfile.
COPY package*.json ./
# Skip lifecycle scripts (like husky prepare) during production install.
RUN npm ci --omit=dev --ignore-scripts --no-audit
# npm is only a build-time installer. Do not retain its CLI dependency tree in
# the runtime image, where it adds attack surface without serving the app.
RUN rm -rf /usr/local/lib/node_modules/npm \
  && rm -f /usr/local/bin/npm /usr/local/bin/npx

# Bundle app source
COPY . .

# The public HTML references long-lived static JavaScript. Rewrite the JadeAssist
# script URLs with a release token so browsers cannot keep the pre-close-button
# bundle after a deployment.
RUN node scripts/version-jadeassist-assets.mjs

# Ensure the uploads directory exists and all files are owned by the node user
# (must be done as root before USER node switch)
RUN mkdir -p uploads && chown -R node:node /app

# Run as non-root user for security
USER node

# Default port (Railway will override PORT at runtime)
ENV PORT=3000
# This Dockerfile is for production deployments only.
# NODE_ENV is set at build time; override via Railway/Docker environment variables if needed.
ENV NODE_ENV=production
ENV EVENTFLOW_PROCESS_TYPE=web
# Pin the container clock explicitly rather than relying on the base image's
# default. node-schedule's cron rules run in this timezone unless a job
# passes an explicit `tz` option (see services/*Scheduler.js) — without this,
# "9am" only means UTC by accident of the node:alpine base image, not by
# contract, and would silently drift on a base-image or platform change.
ENV TZ=UTC

# Expose the port for documentation purposes
EXPOSE 3000

# Web and worker processes each expose /api/ready for their own delivery dependencies.
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'curl -fsS http://localhost:${PORT:-3000}/api/ready || exit 1'

# The production supervisor runs both the web server and the messaging workers.
# /api/ready intentionally stays unavailable until the worker heartbeat is live.
CMD ["sh", "-c", "node scripts/preflight.mjs && exec node scripts/start-production.js"]
