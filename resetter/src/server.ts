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
const docker = createDockerApi(process.env["DOCKER_SOCKET"] || "/var/run/docker.sock");
const server = createResetServer(createResetter(docker, { project }));
server.requestTimeout = 180_000;
server.listen(port, host, () => console.log(`Resetter for project "${project}" on ${host}:${port}`));
