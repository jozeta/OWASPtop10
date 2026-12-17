# Build context: the repository root (see docker-compose.yml).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY presenter/package.json presenter/
COPY packages/trace/package.json packages/trace/
COPY packages/ops-log/package.json packages/ops-log/
COPY packages/llm-client/package.json packages/llm-client/
COPY targets/shop/package.json targets/shop/
COPY targets/portal/package.json targets/portal/
COPY targets/services/package.json targets/services/
COPY targets/fetcher/package.json targets/fetcher/
COPY resetter/package.json resetter/
COPY victim/package.json victim/
COPY mail/package.json mail/
# Only the portal's own dependencies (the other workspaces' package.json files keep the lockfile valid).
RUN npm ci -w portal -w packages/trace -w packages/ops-log -w packages/llm-client --omit=dev --ignore-scripts

# A06 lodash-pollution: each mode's own lodash, installed from that mode's manifest and lockfile (the lockfile's
# integrity is the pin, R3) into /opt/lodash/<mode>. The manifests are named <mode>.package.json in the source, so no
# other install reads them. The final stage copies the three folders, root-owned and read-only for the portal.
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS lodash
WORKDIR /opt/lodash
COPY targets/portal/src/variants/lodash-pollution/vulnerable.package.json vulnerable/package.json
COPY targets/portal/src/variants/lodash-pollution/locks/vulnerable/package-lock.json vulnerable/
COPY targets/portal/src/variants/lodash-pollution/naive.package.json naive/package.json
COPY targets/portal/src/variants/lodash-pollution/locks/naive/package-lock.json naive/
COPY targets/portal/src/variants/lodash-pollution/fixed.package.json fixed/package.json
COPY targets/portal/src/variants/lodash-pollution/locks/fixed/package-lock.json fixed/
RUN set -eu; for m in vulnerable naive fixed; do (cd "$m" && npm ci --ignore-scripts --omit=dev --no-audit --no-fund); done; \
    chmod -R a-w,a+rX /opt/lodash

# A02: the lab CA and the portal's leaf certificate (portal.nordvik.example). Made at image build; this stage is
# discarded, so the CA key (/ca/ca.key) is in no shipped layer. The final stage copies only /out.
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS tls
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /ca
RUN set -eu; mkdir /out; umask 077; \
    openssl ecparam -name prime256v1 -genkey -noout -out ca.key; \
    openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/O=Nordvik/CN=Nordvik Demo Root CA (NOT REAL)" \
      -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out /out/ca.crt; \
    openssl ecparam -name prime256v1 -genkey -noout -out /out/leaf.key; \
    openssl req -new -key /out/leaf.key -subj "/O=Nordvik/CN=portal.nordvik.example" -out leaf.csr; \
    printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:portal.nordvik.example\n' > leaf.ext; \
    openssl x509 -req -in leaf.csr -CA /out/ca.crt -CAkey ca.key -CAcreateserial -days 397 -sha256 -extfile leaf.ext -out /out/leaf.crt; \
    openssl verify -CAfile /out/ca.crt -verify_hostname portal.nordvik.example /out/leaf.crt

# A08 unsigned-update: Nordvik Desktop 4.2.1's release, its manifest, the manifest's Ed25519 signature and the public
# release key (release/make-release.sh). The private key exists only in this stage, which is discarded; the final
# stage copies only /out (the package, latest.json, latest.json.sig and nordvik-desktop.pub).
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS release
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
COPY targets/portal/release/make-release.sh /release/make-release.sh
RUN sh /release/make-release.sh /out

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/trace packages/trace
COPY packages/ops-log packages/ops-log
COPY packages/llm-client packages/llm-client
COPY targets/portal targets/portal
# The leaf key is readable by node only; the certificates are public. (The directory is made first: a
# COPY --chmod on a file would otherwise give the directory it creates the same mode.)
RUN install -d -o root -g root -m 0555 /opt/portal-tls
COPY --from=tls --chown=node:node --chmod=0400 /out/leaf.key /opt/portal-tls/leaf.key
COPY --from=tls --chown=node:node --chmod=0444 /out/leaf.crt /out/ca.crt /opt/portal-tls/
COPY --from=lodash /opt/lodash /opt/lodash
# Nordvik Desktop's update feed (A08 unsigned-update): public files, read-only, root-owned.
RUN install -d -o root -g root -m 0555 /opt/nordvik-desktop
COPY --from=release --chmod=0444 /out/ /opt/nordvik-desktop/
USER node
EXPOSE 3000 80 443
CMD ["node", "targets/portal/src/server.ts"]
