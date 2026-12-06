# Build context: the repository root (see docker-compose.yml).
# A08 insecure-deserialization: Nordvik's preferences service. node-serialize 0.0.4 is installed from vendor/'s
# manifest and lockfile (the lockfile's integrity is the pin, R13; no release fixes CVE-2017-5941) into
# /opt/prefs-vendor, root-owned and read-only. The service has no other dependency.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS vendor
WORKDIR /opt/prefs-vendor
COPY targets/prefs/vendor/package.json targets/prefs/vendor/package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund \
 && chmod -R a-w,a+rX /opt/prefs-vendor

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
# The root package.json only for its "type": "module" (no workspace of the repository is installed here).
COPY package.json ./
COPY targets/prefs/src targets/prefs/src
COPY --from=vendor /opt/prefs-vendor /opt/prefs-vendor
USER node
EXPOSE 4300
# A payload in a read child runs as node too, so it could signal the server: --disable-sigusr1 keeps SIGUSR1 from
# switching on the server's inspector.
CMD ["node", "--disable-sigusr1", "targets/prefs/src/server.ts"]
