import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const port = (name: string, fallback: number) => process.env[name] ?? String(fallback);

/** Browser-facing origins of the running stack (published on 127.0.0.1 by the gateway). */
export const ORIGINS = {
  presenter: `http://127.0.0.1:${port("PRESENTER_PORT", 8080)}`,
  shop: `http://127.0.0.1:${port("SHOP_PORT", 8081)}`,
  portal: `http://127.0.0.1:${port("PORTAL_PORT", 8082)}`,
  intranet: `http://127.0.0.1:${port("INTRANET_PORT", 8083)}`,
  terminal: `http://127.0.0.1:${port("TERMINAL_PORT", 8090)}`,
};

export async function postForm(url: string, fields: Record<string, string>): Promise<{ status: number; text: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text() };
}

export async function compose(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run("docker", ["compose", ...args], { maxBuffer: 10_000_000 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof err.code === "number" ? err.code : 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

/** The image ID of a running service's container, from the Compose project (so `-p` and renames are followed). */
export async function imageOf(service: string): Promise<string> {
  const { stdout } = await compose("images", "--format", "json", service);
  const rows = JSON.parse(stdout || "[]") as { ID?: string; ContainerName?: string }[];
  const id = rows.find((r) => typeof r.ID === "string")?.ID;
  if (!id) throw new Error(`no image for ${service} in: ${stdout}`);
  return id;
}

export async function waitHealthy(service: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { stdout } = await compose("ps", "--format", "json", service);
    const rows = stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { Health?: string });
    if (rows.length > 0 && rows.every((r) => r.Health === "healthy")) return;
    if (Date.now() > deadline) throw new Error(`${service} not healthy after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Reads a presenter trace stream (the server sends history first, then live events) until an event
 * matching `match` arrives. Returns that event, or throws once `ms` have passed without a match.
 */
export async function readTrace(
  variant: string,
  match: (event: Record<string, unknown>) => boolean,
  ms = 5000,
): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let seen = 0;
  try {
    const res = await fetch(`${ORIGINS.presenter}/api/trace/${variant}`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? ""; // keep the unfinished tail; the parsed lines are dropped
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line.slice(5)) as Record<string, unknown>;
        } catch {
          continue; // not JSON: ignore
        }
        seen++;
        if (match(event)) return event;
      }
    }
  } catch (err) {
    if (!(err instanceof Error && err.name === "AbortError")) throw err;
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  throw new Error(`no matching trace event for ${variant} within ${ms} ms (${seen} events seen)`);
}
