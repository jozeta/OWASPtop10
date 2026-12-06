// The desktop agent's start (A08 unsigned-update, R7): what Nordvik Desktop's installer shipped with. It fetches the lab
// CA's certificate and Nordvik's public release key directly from the portal (AGENT_PORTAL, `http://10.68.0.12:3000`
// on nordvik, never through the hotel Wi-Fi), keeps them in AGENT_DIR, then starts the agent with them pinned.
import { createPublicKey } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startAgent } from "./agent.ts";

function fail(message: string): never {
  console.error(`agent: ${message}; refusing to start.`);
  process.exit(1);
}

const ADDRESS = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;
const listen = ADDRESS.exec(process.env["AGENT_LISTEN"] ?? "");
if (!listen || listen[1] === "0.0.0.0" || listen[1]!.startsWith("127.")) fail("AGENT_LISTEN must be <its nordvik IPv4 address>:<port>");
const proxy = ADDRESS.exec(process.env["AGENT_PROXY"] ?? "");
if (!proxy || proxy[1] === "0.0.0.0") fail("AGENT_PROXY must be <the Wi-Fi proxy's IPv4 address>:<port>");
const portal = process.env["AGENT_PORTAL"] ?? "";
if (!/^http:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(portal)) fail("AGENT_PORTAL must be http://<the portal's IPv4 address>:<port>");
const dir = process.env["AGENT_DIR"] ?? "/tmp/agent";

/** One of the portal's public files, retried for a minute while the portal starts. */
async function fetchPinned(path: string): Promise<string> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const res = await fetch(`${portal}${path}`, { signal: AbortSignal.timeout(5_000), redirect: "error" });
      const text = await res.text();
      if (res.ok && text.length <= 8192) return text;
    } catch {
      // Not up yet.
    }
    if (Date.now() > deadline) fail(`${portal}${path} could not be fetched`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

const ca = await fetchPinned("/__tls/ca.crt");
const pub = await fetchPinned("/__updates/nordvik-desktop.pub");
if (!ca.startsWith("-----BEGIN CERTIFICATE-----")) fail("the CA is not a PEM certificate");
const releaseKey = createPublicKey(pub);
if (releaseKey.asymmetricKeyType !== "ed25519") fail("the release key is not an Ed25519 public key");
await mkdir(dir, { recursive: true, mode: 0o700 });
await writeFile(join(dir, "ca.crt"), ca, { mode: 0o444 });
await writeFile(join(dir, "nordvik-desktop.pub"), pub, { mode: 0o444 });
console.log("agent: the CA and the release key were fetched directly from the portal");

startAgent({ proxy: { host: proxy[1]!, port: Number(proxy[2]) }, ca, releaseKey, dir, listen: { host: listen[1]!, port: Number(listen[2]) } });
