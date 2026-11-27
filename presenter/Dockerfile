# Build context: the repository root (see docker-compose.yml).
FROM node:24-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY presenter/package.json presenter/
COPY packages/trace/package.json packages/trace/
COPY targets/shop/package.json targets/shop/
COPY targets/portal/package.json targets/portal/
COPY resetter/package.json resetter/

# Everything needed to compile the browser client (includes typescript).
FROM manifests AS build
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY packages packages
COPY presenter presenter
RUN npm run build:client

# Production dependencies only.
FROM manifests AS deps
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json package-lock.json ./
COPY packages packages
COPY presenter presenter
COPY --from=build /app/presenter/public/js presenter/public/js
# Lesson content. The foundation uses the test fixtures; Task 7 switches CONTENT_DIR to content/.
COPY test/fixtures/content test/fixtures/content
# Target sources, so the Fix step can show diffs.
COPY targets targets
COPY vendor vendor
USER node
EXPOSE 8080
CMD ["node", "presenter/src/server.ts"]
