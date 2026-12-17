# Build context: the repository root (see docker-compose.yml).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS deps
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
# Only the mail catcher's own dependencies (the other workspaces' package.json files keep the lockfile valid).
RUN npm ci -w mail --omit=dev --ignore-scripts

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY mail mail
USER node
EXPOSE 8025
CMD ["node", "mail/src/server.ts"]
