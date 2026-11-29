# Build context: the repository root (see docker-compose.yml). Nordvik's fetch worker: Node with no
# npm dependencies, and Debian's curl for the Vulnerable and Naive modes (curl.ts bounds it).
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY packages/trace/package.json packages/trace/
COPY packages/trace/src packages/trace/src
COPY targets/fetcher/package.json targets/fetcher/
COPY targets/fetcher/src targets/fetcher/src
USER node
EXPOSE 4000
CMD ["node", "targets/fetcher/src/server.ts"]
