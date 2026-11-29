# Build context: the repository root (see docker-compose.yml).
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
# Only the portal's own dependencies (the other workspaces' package.json files keep the lockfile valid).
RUN npm ci -w portal -w packages/trace --omit=dev --ignore-scripts

# A02: the lab CA and the portal's leaf certificate (portal.nordvik.example). Made at image build; this stage is
# discarded, so the CA key (/ca/ca.key) is in no shipped layer. The final stage copies only /out.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS tls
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

FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY packages/trace packages/trace
COPY targets/portal targets/portal
# The leaf key is readable by node only; the certificates are public. (The directory is made first: a
# COPY --chmod on a file would otherwise give the directory it creates the same mode.)
RUN install -d -o root -g root -m 0555 /opt/portal-tls
COPY --from=tls --chown=node:node --chmod=0400 /out/leaf.key /opt/portal-tls/leaf.key
COPY --from=tls --chown=node:node --chmod=0444 /out/leaf.crt /out/ca.crt /opt/portal-tls/
USER node
EXPOSE 3000 80 443
CMD ["node", "targets/portal/src/server.ts"]
