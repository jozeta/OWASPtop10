# Build context: the repository root (see docker-compose.yml).
# A08 unsigned-update: Nordvik Desktop's update agent on Erik's laptop. Node's built-ins only (no dependency); tar,
# gzip and sh from the base image unpack and run an update. The laptop's Documents are two small fake files, read-only.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
# The root package.json only for its "type": "module" (no workspace of the repository is installed here).
COPY package.json ./
COPY targets/agent/src targets/agent/src
RUN set -eu; install -d -m 0755 /srv/laptop /srv/laptop/Documents; \
    printf '%%PDF-1.4\n%% Lab file, not a real document: Erik Lund, bank details (fake).\n%%%%EOF\n' > /srv/laptop/Documents/bank-details.pdf; \
    printf '%%PDF-1.4\n%% Lab file, not a real document: Erik Lund, payslips 2026 (fake).\n%%%%EOF\n' > /srv/laptop/Documents/payslips-2026.pdf; \
    chmod 0444 /srv/laptop/Documents/*.pdf; chmod 0555 /srv/laptop/Documents /srv/laptop
USER node
EXPOSE 4400
# An update's install.sh runs as node too, so it could signal the agent: --disable-sigusr1 keeps SIGUSR1 from switching
# on the agent's inspector.
CMD ["node", "--disable-sigusr1", "targets/agent/src/start.ts"]
