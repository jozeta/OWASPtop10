# Build context: the repository root (see docker-compose.yml).
# A08 dependency-confusion: Nordvik's build server. npm is the one in the pinned Node image (11.19.1). The server has no
# dependency of its own; each build installs invoice-export's packages from the internal registry into a fresh folder
# on /tmp (build.ts).
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
# npm's own global settings for every build: no update check, no audit and no funding requests to the registry (lab
# plumbing; a build's project files are the recipe's).
RUN printf 'update-notifier=false\naudit=false\nfund=false\nunicode=true\n' > /usr/local/etc/npmrc
# The root package.json only for its "type": "module" (no workspace of the repository is installed here).
COPY package.json ./
COPY targets/builder/src targets/builder/src
COPY targets/builder/locks targets/builder/locks
USER node
EXPOSE 4200
# A build's install scripts run as node too, so they could signal the server: --disable-sigusr1 keeps SIGUSR1 from
# switching on the server's inspector.
CMD ["node", "--disable-sigusr1", "targets/builder/src/server.ts"]
