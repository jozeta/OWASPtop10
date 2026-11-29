# Build context: the repository root (see docker-compose.yml).
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY presenter/package.json presenter/
COPY packages/trace/package.json packages/trace/
COPY targets/shop/package.json targets/shop/
COPY targets/portal/package.json targets/portal/
COPY targets/services/package.json targets/services/
COPY targets/fetcher/package.json targets/fetcher/
COPY resetter/package.json resetter/
COPY victim/package.json victim/
COPY mail/package.json mail/

# Everything needed to compile the browser client (includes typescript).
FROM manifests AS build
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY packages packages
COPY presenter presenter
RUN npm run build:client

# Production dependencies of the presenter only (not the targets', the resetter's or the victim's).
FROM manifests AS deps
RUN npm ci -w presenter -w packages/trace --omit=dev --ignore-scripts

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json package-lock.json ./
COPY packages packages
COPY presenter presenter
COPY --from=build /app/presenter/public/js presenter/public/js
# Lesson content.
COPY content content
# Target sources, so the Fix step can show diffs.
COPY targets targets
COPY vendor vendor
USER node
EXPOSE 8080
CMD ["node", "presenter/src/server.ts"]
