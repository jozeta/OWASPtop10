# Build context: the repository root (see docker-compose.yml).
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY presenter/package.json presenter/
COPY packages/trace/package.json packages/trace/
COPY targets/shop/package.json targets/shop/
COPY targets/portal/package.json targets/portal/
COPY resetter/package.json resetter/
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/trace packages/trace
COPY targets/shop targets/shop
USER node
EXPOSE 3000
CMD ["node", "targets/shop/src/server.ts"]
