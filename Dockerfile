# The Open Invoice server and the built app, on Node 24.
# Build: docker build -t open-invoice .
# Run:   docker run --env-file server/.env -p 8787:8787 open-invoice

# Install everything and build the app.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
RUN npm ci
COPY . .
RUN npm run build

# The server's source without its tests and test helper.
FROM build AS pruned
RUN find server/src packages/shared/src -name '*.test.ts' -delete \
 && rm server/src/testing.ts

# Production dependencies of the server and packages/shared only.
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace=server --workspace=packages/shared \
 && npm cache clean --force

FROM node:24-slim AS run
ENV NODE_ENV=production \
    PORT=8787
WORKDIR /app
# The @open-invoice/shared link in node_modules is relative, so packages/shared must sit at the same path.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=pruned /app/server/package.json ./server/
COPY --from=pruned /app/server/src ./server/src
COPY --from=pruned /app/packages/shared/package.json ./packages/shared/
COPY --from=pruned /app/packages/shared/src ./packages/shared/src
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/LICENSE ./

USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 8787}/api/health`, { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node is the process, not npm, so a SIGTERM from docker stop reaches the server.
CMD ["node", "server/src/index.ts"]
