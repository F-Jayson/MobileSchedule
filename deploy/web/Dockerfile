# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder
WORKDIR /workspace/desktop

RUN corepack enable && corepack prepare pnpm@12.14.0 --activate

# 仅复制 workspace 元数据与构建所需子包（排除 Electron 二进制下载）
COPY desktop/package.json desktop/pnpm-workspace.yaml desktop/tsconfig.base.json ./
COPY desktop/packages/core/package.json ./packages/core/
COPY desktop/packages/storage/package.json ./packages/storage/
COPY desktop/apps/server/package.json ./apps/server/
COPY desktop/apps/web/package.json ./apps/web/

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN pnpm install --filter @fjnu-schedule/core... --filter @fjnu-schedule/storage... --filter @fjnu-schedule/server... --filter @fjnu-schedule/web... --no-frozen-lockfile

# 复制源码（apps/web 复用 apps/electron/src/renderer/src 共享组件与页面）
COPY desktop/packages/core ./packages/core
COPY desktop/packages/storage ./packages/storage
COPY desktop/apps/server ./apps/server
COPY desktop/apps/web ./apps/web
COPY desktop/apps/electron/src/renderer/src ./apps/electron/src/renderer/src

RUN pnpm --filter @fjnu-schedule/core build \
  && pnpm --filter @fjnu-schedule/storage build \
  && pnpm --filter @fjnu-schedule/server build \
  && pnpm --filter @fjnu-schedule/web build

FROM node:22-bookworm-slim AS runner
WORKDIR /app/desktop

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=5280
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/desktop/apps/web/dist

RUN corepack enable && corepack prepare pnpm@12.14.0 --activate

COPY desktop/package.json desktop/pnpm-workspace.yaml ./
COPY desktop/packages/core/package.json ./packages/core/
COPY desktop/packages/storage/package.json ./packages/storage/
COPY desktop/apps/server/package.json ./apps/server/

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN pnpm install --prod --filter @fjnu-schedule/server... --no-frozen-lockfile

COPY --from=builder /workspace/desktop/packages/core/dist ./packages/core/dist
COPY --from=builder /workspace/desktop/packages/storage/dist ./packages/storage/dist
COPY --from=builder /workspace/desktop/apps/server/dist ./apps/server/dist
COPY --from=builder /workspace/desktop/apps/web/dist ./apps/web/dist

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 5280

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5280/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/server/dist/index.js"]
