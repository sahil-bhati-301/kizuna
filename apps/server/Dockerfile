# One image for the API and the worker (W06-4). Build from the repository root:
#   docker build -f apps/server/Dockerfile -t kizuna-server .
# Start the API with the default command, the worker with: node dist/worker.js
# (see fly.toml processes). Runs as the unprivileged `node` user.

# 1. Prune the workspace to @kizuna/server and its workspace dependencies.
FROM node:22-alpine AS pruner
WORKDIR /repo
ARG TURBO_VERSION=2.11.13
RUN corepack enable && npm install -g turbo@${TURBO_VERSION}
COPY . .
RUN turbo prune @kizuna/server --docker

# 2. Install, build, and deploy production dependencies to /out.
FROM node:22-alpine AS builder
WORKDIR /repo
RUN corepack enable
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
# turbo prune leaves out root config files the packages extend.
COPY --from=pruner /repo/tsconfig.base.json ./
RUN pnpm --filter @kizuna/server... build
RUN pnpm --filter @kizuna/server deploy --prod --legacy /out
# Sources, tests and config are not needed at run time.
RUN cd /out && rm -rf src Dockerfile vitest.config.ts tsconfig*.json CLAUDE.md
# Optional peers of better-auth (Next.js, CLI and test tooling) that pnpm auto-installs: not used at
# run time. (@opentelemetry/api stays: pg-boss imports it.)
RUN cd /out/node_modules/.pnpm && rm -rf react@* react-dom@* scheduler@* lightningcss* next@* @next+* @img+* sharp@* styled-jsx@* @esbuild+* esbuild@* drizzle-kit@* vitest@* rollup@* vite@* @rollup+*

# 3. Runtime image: plain Alpine plus the Node binary only (no npm, corepack or yarn).
FROM alpine:3.22 AS runtime
RUN addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
# Shared libraries the Alpine Node binary links against (musl is in the base).
COPY --from=builder /usr/lib/libstdc++.so.6* /usr/lib/libgcc_s.so.1 /usr/lib/
ENV NODE_ENV=production
WORKDIR /app
COPY --from=builder --chown=node:node /out/ .
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
