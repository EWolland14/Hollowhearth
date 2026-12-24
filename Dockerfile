# Multi-stage production Dockerfile for Hollowhearth (Google Cloud Run ready)
# Serves Vite client + authoritative WebSocket private multiplayer server on $PORT (8080).

FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/

RUN npm ci

COPY content ./content
COPY packages ./packages
COPY build-meta.json ./build-meta.json

RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/

RUN npm ci --omit=dev

COPY content ./content
COPY build-meta.json ./build-meta.json
COPY --from=builder /app/packages/engine/dist ./packages/engine/dist
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/client/dist ./packages/client/dist

EXPOSE 8080

CMD ["node", "packages/server/dist/index.js"]
