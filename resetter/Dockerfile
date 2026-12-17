# Build context: resetter/ (see docker-compose.yml). No npm dependencies.
FROM node:26-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY src src
# Runs as `node`; compose adds the Docker socket's group (DOCKER_SOCKET_GID) with group_add.
USER node
EXPOSE 7000
CMD ["node", "src/server.ts"]
