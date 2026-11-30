# Supstaff production image.
#
#   docker build -t supstaff .
#   docker run --rm -e DATABASE_URL=... supstaff node migrate.cjs   # every deploy
#   docker run --rm -e DATABASE_URL=... supstaff node seed.cjs      # first deploy only
#   docker run --rm -e DATABASE_URL=... supstaff node sf-link.cjs <projectId>  # link to Salesforce
#   docker run -p 3000:3000 --env-file .env.production supstaff      # the web app
#   docker run --env-file .env.production -e APP_URL=http://web:3000 supstaff node cron.cjs
#
# One image, several roles (web / migrate / seed / sf-link / cron). Debian slim rather than Alpine
# because @node-rs/argon2 ships a glibc build in the lockfile.

ARG NODE_IMAGE=node:22-bookworm-slim

# ---------------------------------------------------------------- deps
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------- build
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build && npm run build:ops

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
# TZ: run on the house's clock (same as the test suite). Vercel reserves TZ,
# so this mitigates BUG-01 for container deployments only — the in-code fix in
# docs/TESTING.md is still needed for Vercel.
ENV NODE_ENV=production \
    TZ=Europe/London \
    CRON_CONFIG=./cron.json \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Standalone server + its traced node_modules, static assets, public files.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Ops entrypoints: migrations (+ SQL files) and the cron runner (+ schedules).
COPY --from=build --chown=node:node /app/build/ops/migrate.cjs ./migrate.cjs
COPY --from=build --chown=node:node /app/build/ops/cron-runner.cjs ./cron.cjs
COPY --from=build --chown=node:node /app/build/ops/seed.cjs ./seed.cjs
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY --from=build --chown=node:node /app/build/ops/sf-link-site.cjs ./sf-link.cjs
# Container schedules: tighter than Vercel Hobby allows (outbox 5 min, Salesforce 15 min).
COPY --from=build --chown=node:node /app/ops/cron.container.json ./cron.json

# Never run as root.
USER node
EXPOSE 3000
CMD ["node", "server.js"]
