# Build context: resetter/ (see docker-compose.yml). No npm dependencies.
FROM node:24-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY src src
# Runs as `node`; compose adds the Docker socket's group (DOCKER_SOCKET_GID) with group_add.
USER node
EXPOSE 7000
CMD ["node", "src/server.ts"]
