# Build context: the repository root (see docker-compose.yml).
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS jquery
# A06 jquery-xss: the three jQuery builds the product page serves, fetched in this discarded stage and checked
# against the pinned SHA256SUMS (R3). The 1.x mirror serves the same file; the 3.x mirror is the npm tarball, whose
# package/dist/jquery.min.js is the same file. Only the checked files reach the final image; curl stays here.
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /out
COPY targets/shop/vendor/SHA256SUMS /tmp/SHA256SUMS
RUN set -eu; \
    get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -o "$1" "$2"; }; \
    get jquery-1.8.3.min.js https://code.jquery.com/jquery-1.8.3.min.js \
      || get jquery-1.8.3.min.js https://ajax.googleapis.com/ajax/libs/jquery/1.8.3/jquery.min.js; \
    for v in 3.4.1 3.7.1; do \
      get "jquery-$v.min.js" "https://code.jquery.com/jquery-$v.min.js" \
        || { get /tmp/jquery.tgz "https://registry.npmjs.org/jquery/-/jquery-$v.tgz" \
             && tar -xzOf /tmp/jquery.tgz package/dist/jquery.min.js > "jquery-$v.min.js"; }; \
    done; \
    sha256sum -c --strict /tmp/SHA256SUMS; \
    chmod 0444 jquery-*.min.js

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS deps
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
# Only the shop's own dependencies (the other workspaces' package.json files keep the lockfile valid).
RUN npm ci -w shop -w packages/trace --omit=dev --ignore-scripts

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/trace packages/trace
COPY targets/shop targets/shop
COPY --from=jquery /out /app/vendor/jquery
USER node
EXPOSE 3000
CMD ["node", "targets/shop/src/server.ts"]
