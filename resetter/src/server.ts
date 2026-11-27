// The resetter: the only container with the Docker socket. It restarts this project's
// resettable demo targets and does nothing else. Listens only on the `control` network.
import { createDockerApi } from "./docker.ts";
import { createResetServer, parseListen } from "./http.ts";
import { createResetter } from "./reset.ts";

const project = process.env["COMPOSE_PROJECT_NAME"] ?? "";
if (!project) {
  console.error("COMPOSE_PROJECT_NAME is not set; refusing to start (it scopes which containers may be restarted).");
  process.exit(1);
}

const { host, port } = parseListen(process.env["RESETTER_LISTEN"]);
const socket = process.env["DOCKER_SOCKET"] || "/var/run/docker.sock";
const docker = createDockerApi(socket);
// Fail at startup, not at the first Reset, when the socket can't be used (on Linux usually a wrong
// DOCKER_SOCKET_GID: the socket is root:docker 0660 there). The healthcheck pings it again.
try {
  await docker.ping();
} catch (err) {
  const code = (err as { code?: unknown }).code;
  console.error(`Cannot use the Docker socket ${socket}: ${err instanceof Error ? err.message : String(err)}.` +
    (code === "EACCES" ? " Set DOCKER_SOCKET_GID to the socket's group id (stat -c %g /var/run/docker.sock)." : ""));
  process.exit(1);
}
const server = createResetServer(createResetter(docker, { project }));
server.requestTimeout = 180_000;
server.listen(port, host, () => console.log(`Resetter for project "${project}" on ${host}:${port}`));
