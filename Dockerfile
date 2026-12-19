# ──────────────────────────────────────────────────────────────────────────
# WindowChat production Docker image
#
# Multi-stage build:
#   1. deps  — install node_modules with npm ci (cached layer)
#   2. build — compile the Vite/Nitro server bundle into .output/
#   3. run   — slim runtime with only .output/ and production deps
#
# The server is a Node server (Nitro node-server preset), NOT a static site.
# Supabase connection happens at runtime — only build-time env vars (VITE_*)
# are baked in during the build stage.
# ──────────────────────────────────────────────────────────────────────────

# ── Stage 1: deps ──────────────────────────────────────────────────────────
FROM node:22.12-slim AS deps
WORKDIR /app

# Copy lockfile + manifest first for layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=optional

# ── Stage 2: build ─────────────────────────────────────────────────────────
FROM node:22.12-slim AS build
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build-time env vars (compiled into the browser bundle)
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY

# Build the server + client bundle
RUN npm run build

# Prune devDependencies from the final node_modules
RUN npm prune --omit=dev

# ── Stage 3: runtime ──────────────────────────────────────────────────────
FROM node:22.12-slim AS runtime
WORKDIR /app

# Non-root user for security
RUN groupadd --system app && useradd --system --gid app --create-home app

# Copy only what the runtime needs
COPY --from=build --chown=app:app /app/.output ./.output
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/package.json ./package.json

USER app

EXPOSE 3000

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

# Lightweight healthcheck — the app serves /healthz
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", ".output/server/index.mjs"]
