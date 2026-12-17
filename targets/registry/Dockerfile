# Build context: the repository root (see docker-compose.yml).
# A08 dependency-confusion: Nordvik's internal npm registry, Verdaccio 6.11.4 installed from vendor/'s manifest and
# lockfile (the lockfile's integrity is the pin, R13). Its storage is made in a discarded stage that publishes the
# four internal packages from internal/; the image keeps only that storage, and start.sh copies it to tmpfs at start.
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS deps
WORKDIR /app
COPY targets/registry/vendor/package.json targets/registry/vendor/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM deps AS seed
COPY targets/registry/seed-config.yaml targets/registry/seed.sh /app/
COPY targets/registry/internal /internal
RUN sh /app/seed.sh

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=seed /seed/storage /opt/registry-seed/storage
COPY --from=seed /seed/SHA512SUMS /opt/registry-seed/SHA512SUMS
COPY targets/registry/config.yaml targets/registry/start.sh /app/
RUN chmod -R a-w,a+rX /app /opt/registry-seed
USER node
EXPOSE 4873
CMD ["sh", "/app/start.sh"]
