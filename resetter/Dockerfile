# Build context: resetter/ (see docker-compose.yml). No npm dependencies.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY src src
# Runs as `node`; compose adds the Docker socket's group (DOCKER_SOCKET_GID) with group_add.
USER node
EXPOSE 7000
CMD ["node", "src/server.ts"]
