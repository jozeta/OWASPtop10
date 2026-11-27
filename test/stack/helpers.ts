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

/** Reads the first SSE batch of a presenter trace stream (the server sends history first). */
export async function readTrace(variant: string, ms = 3000): Promise<Array<Record<string, unknown>>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const events: Array<Record<string, unknown>> = [];
  try {
    const res = await fetch(`${ORIGINS.presenter}/api/trace/${variant}`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (const line of buf.split("\n")) {
        if (line.startsWith("data:")) {
          try {
            events.push(JSON.parse(line.slice(5)) as Record<string, unknown>);
          } catch {
            // partial line: wait for more
          }
        }
      }
      if (events.length > 0) {
        await new Promise((r) => setTimeout(r, 300));
        break;
      }
    }
  } catch {
    // aborted by the timeout: return what we have
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  return events;
}
