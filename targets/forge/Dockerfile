# Build context: the repository root (see docker-compose.yml).
# Nordvik Git, the CI/CD lab's forge (S-1): Node with no npm dependency, and git from the pinned Node image's Debian
# (bookworm 12): git 2.39.5 (Debian 1:2.39.5-0+deb12u3 when this was written; the stack test checks 2.39), whose
# `git http-backend` the forge runs per request (git.ts bounds it).

# The seed repositories, made in a stage of its own and discarded (the same pinned image as the intranet's handbook):
# fixed authors and dates, so every build makes the same commits. Only the bare repositories reach the image.
FROM alpine/git:v2.54.1@sha256:27279f417b0d0f6267fe22468fb12ecc2dd84783e6b44a6642d1c31f61e174b7 AS seed
COPY targets/forge/seed /seed
RUN sh /seed/make-repos.sh /out

FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
RUN apt-get update \
 && apt-get install -y --no-install-recommends git \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
# The root package.json only for its "type": "module" (no workspace of the repository is installed here); the audit
# store is Nordvik Ops · Logs' (packages/ops-log, no dependencies).
COPY package.json ./
COPY packages/ops-log/package.json packages/ops-log/
COPY packages/ops-log/src packages/ops-log/src
COPY targets/forge/src targets/forge/src
# The seed is root's and read-only; the forge copies it to /tmp at every start.
COPY --from=seed /out /opt/forge-seed
RUN chmod -R a-w,a+rX /opt/forge-seed
USER node
EXPOSE 3000
CMD ["node", "--disable-sigusr1", "targets/forge/src/server.ts"]
