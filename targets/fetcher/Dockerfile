# Build context: the repository root (see docker-compose.yml). Nordvik's fetch worker: Node with no
# npm dependencies, and Debian's curl for the Vulnerable and Naive modes (curl.ts bounds it).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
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
