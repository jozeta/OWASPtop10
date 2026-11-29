# Build context: the repository root (see docker-compose.yml).
# The build has internet (npm, Playwright's Chromium download, apt for its libraries); the running
# container is on the internal `nordvik` network only.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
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
# Only the victim's own dependencies (the other workspaces' package.json files keep the lockfile valid).
RUN npm ci -w victim --omit=dev --ignore-scripts
# Chromium and the system libraries it needs, as root at build time only.
RUN npx playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*
# certutil, to trust the lab CA in the hotel Wi-Fi run's own NSS database (A02); nothing else is added.
RUN apt-get update && apt-get install -y --no-install-recommends libnss3-tools && rm -rf /var/lib/apt/lists/*
COPY packages/trace packages/trace
COPY victim/src victim/src
USER node
EXPOSE 7002
CMD ["node", "victim/src/server.ts"]
