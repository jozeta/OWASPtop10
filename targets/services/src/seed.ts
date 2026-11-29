// What Nordvik Ops keeps in the internal cache (cache.nordvik.internal): its deploy token, its
// feature flags and a staff session. Nordvik Ops writes it at every start, so a Reset (which restarts
// Redis and then Ops) reseeds it. All of it is fake demo data.
import { createClient } from "redis";

export const DEPLOY_TOKEN = "DEMO-DEPLOY-TOKEN-NOT-REAL"; // secret-scan:allow
export const OPS_SESSION_KEY = "session:ops:4f1c9e27b8d34a06";

export const SEED: Readonly<Record<string, string>> = {
  "ops:deploy-token": DEPLOY_TOKEN,
  "ops:flags": JSON.stringify({ maintenance: false }),
  [OPS_SESSION_KEY]: JSON.stringify({ user: "henrik.dahl", role: "ops-admin" }),
};

/** Writes the seed to the Redis at `url` (one connection, closed afterwards). */
export async function seedRedis(url: string): Promise<void> {
  const client = createClient({ url, socket: { connectTimeout: 3000, reconnectStrategy: false } });
  client.on("error", () => {
    // Reported by the rejected connect or command below.
  });
  await client.connect();
  try {
    for (const [key, value] of Object.entries(SEED)) await client.set(key, value);
  } finally {
    await client.close();
  }
}
