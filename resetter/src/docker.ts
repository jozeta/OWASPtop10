// The resetter's whole view of the Docker Engine API: list containers by label and restart one.
// Plain HTTP over the unix socket, no dependencies. Endpoints (Engine API v1.47+):
//   GET  /containers/json?all=true&filters={"label":[...]}     ContainerList (label filters are ANDed)
//   GET  /containers/json?all=true&filters={"id":[..],"status":["running"],"health":["healthy","none"]}
//   POST /containers/{id}/restart?t=2                          ContainerRestart (204)
//   GET  /_ping                                                SystemPing (200 "OK"): proves socket access
import { request } from "node:http";

export interface ContainerRef {
  id: string;
  service: string;
  /** The Compose services this one depends on (its `com.docker.compose.depends_on` label), if any. */
  dependsOn?: string[];
}

export interface DockerApi {
  /** Containers carrying every one of `labels` ("key=value"), checked again on our side. */
  listContainers(labels: string[]): Promise<ContainerRef[]>;
  restart(id: string): Promise<void>;
  /** Running, and healthy (or without a healthcheck). */
  isReady(id: string): Promise<boolean>;
  /** Resolves when the Engine answers on the socket; rejects (e.g. EACCES with the wrong group) otherwise. */
  ping(): Promise<void>;
}

export class DockerError extends Error {}

const CONTAINER_ID = /^[0-9a-f]{64}$/;
const SERVICE_LABEL = "com.docker.compose.service";
// Compose writes depends_on as "service:condition:restart" entries joined by commas.
const DEPENDS_ON_LABEL = "com.docker.compose.depends_on";

function dependsOnOf(label: unknown): string[] {
  if (typeof label !== "string") return [];
  return label
    .split(",")
    .map((entry) => entry.split(":")[0]!.trim())
    .filter((name) => name !== "");
}
const MAX_RESPONSE = 4 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

function call(socketPath: string, method: "GET" | "POST", path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, method, path, headers: { host: "docker" }, timeout: TIMEOUT_MS }, (res) => {
      let size = 0;
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_RESPONSE) return void req.destroy(new DockerError("Docker response too large"));
        chunks.push(c);
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new DockerError(`Docker ${method} ${path.split("?")[0]} timed out`)));
    req.on("error", reject);
    req.end();
  });
}

function listPath(filters: Record<string, string[]>): string {
  return `/containers/json?all=true&filters=${encodeURIComponent(JSON.stringify(filters))}`;
}

function parseLabel(label: string): [string, string] {
  const i = label.indexOf("=");
  if (i < 1) throw new DockerError(`label filter must be key=value: ${label}`);
  return [label.slice(0, i), label.slice(i + 1)];
}

async function list(socketPath: string, filters: Record<string, string[]>): Promise<{ Id?: unknown; Labels?: unknown }[]> {
  const { status, body } = await call(socketPath, "GET", listPath(filters));
  if (status !== 200) throw new DockerError(`Docker list containers answered ${status}`);
  const parsed = JSON.parse(body) as unknown;
  if (!Array.isArray(parsed)) throw new DockerError("Docker list containers did not return an array");
  return parsed as { Id?: unknown; Labels?: unknown }[];
}

export function createDockerApi(socketPath: string): DockerApi {
  return {
    async listContainers(labels) {
      const wanted = labels.map(parseLabel);
      if (wanted.length === 0) throw new DockerError("refusing to list containers without a label filter");
      const out: ContainerRef[] = [];
      for (const c of await list(socketPath, { label: labels })) {
        // Don't trust the filter alone: every requested label must be on the container exactly.
        const l = (typeof c.Labels === "object" && c.Labels !== null ? c.Labels : {}) as Record<string, unknown>;
        if (typeof c.Id !== "string" || !CONTAINER_ID.test(c.Id)) continue;
        if (!wanted.every(([k, v]) => l[k] === v)) continue;
        const service = l[SERVICE_LABEL];
        if (typeof service !== "string" || service === "") continue;
        const dependsOn = dependsOnOf(l[DEPENDS_ON_LABEL]);
        out.push(dependsOn.length > 0 ? { id: c.Id, service, dependsOn } : { id: c.Id, service });
      }
      return out;
    },

    async restart(id) {
      if (!CONTAINER_ID.test(id)) throw new DockerError("invalid container id");
      const { status } = await call(socketPath, "POST", `/containers/${id}/restart?t=2`);
      if (status !== 204) throw new DockerError(`Docker restart answered ${status}`);
    },

    async ping() {
      const { status } = await call(socketPath, "GET", "/_ping");
      if (status !== 200) throw new DockerError(`Docker ping answered ${status}`);
    },

    async isReady(id) {
      if (!CONTAINER_ID.test(id)) throw new DockerError("invalid container id");
      const rows = await list(socketPath, { id: [id], status: ["running"], health: ["healthy", "none"] });
      return rows.some((c) => c.Id === id);
    },
  };
}
