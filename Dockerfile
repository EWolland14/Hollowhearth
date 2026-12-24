# Multi-stage production Dockerfile for Hollowhearth (Google Cloud Run ready)

FROM node:22-slim AS builder
WORKDIR /app

ARG SHORT_SHA=unknown

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/client/package.json packages/client/

RUN npm ci

COPY content ./content
COPY packages ./packages

RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app

ARG SHORT_SHA=unknown
ENV NODE_ENV=production
ENV PORT=8080
ENV BUILD_COMMIT=${SHORT_SHA}

COPY server.mjs ./server.mjs
COPY --from=builder /app/packages/client/dist ./packages/client/dist

EXPOSE 8080

CMD ["node", "server.mjs"]
