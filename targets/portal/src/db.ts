import pg from "pg";

/**
 * Creates a pool and waits (up to a minute) for PostgreSQL to accept queries: it initialises slowly
 * on a fresh tmpfs. `overrides` picks another role than the portal's own (`DB_USER`/`DB_PASSWORD`).
 */
export async function connectWithRetry(env: NodeJS.ProcessEnv, overrides: { user?: string; password?: string } = {}): Promise<pg.Pool> {
  const pool = new pg.Pool({
    host: env["DB_HOST"] ?? "postgres",
    user: overrides.user ?? env["DB_USER"] ?? "portal",
    password: overrides.password ?? env["DB_PASSWORD"],
    database: env["DB_NAME"] ?? "nordvik",
    max: 5,
  });
  // An idle client can error when the database restarts; without a listener that would crash the process.
  pool.on("error", (err) => console.error("idle database client error:", err.message));
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await pool.query("SELECT 1");
      return pool;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
