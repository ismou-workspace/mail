# syntax=docker/dockerfile:1.7
# Build: docker build -t ghcr.io/ismou-workspace/mail .
ARG NODE_VERSION=26.14.0

FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install --global pnpm@11.16.0
WORKDIR /repo

FROM base AS build
# Toolchain for native modules (better-sqlite3, when no prebuilt binary matches).
RUN apk add --no-cache python3 make g++
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --filter "@ismou-workspace/mail-api..." --filter "@ismou-workspace/mail-web..."
RUN pnpm --filter @ismou-workspace/mail-web build && pnpm --filter @ismou-workspace/mail-api build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @ismou-workspace/mail-api deploy --prod --legacy /prod

FROM node:${NODE_VERSION}-alpine AS runtime
# PUBLIC_URL and CORE_URL are required at runtime: the public URL of this app (an origin, maybe
# with a base path) and the origin of its core. CORE_INTERNAL_URL is optional.
ENV NODE_ENV=production \
    PORT=8080 \
    DATABASE_PATH=/data/mail.db \
    WEB_ROOT=/app/web \
    MIGRATIONS_FOLDER=/app/drizzle
WORKDIR /app
COPY --from=build /prod/node_modules ./node_modules
COPY --from=build /repo/api/dist ./dist
COPY --from=build /repo/api/drizzle ./drizzle
COPY --from=build /repo/web/dist ./web
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
# 2525 receives mail: map the host's port 25 to it.
EXPOSE 8080 2525
HEALTHCHECK --interval=30s --timeout=3s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + new URL(process.env.PUBLIC_URL).pathname.replace(/\/$/, '') + '/.well-known/ismou/app.json').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/server.mjs"]
