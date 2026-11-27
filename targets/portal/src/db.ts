import pg from "pg";

/** Creates the pool and waits (up to `timeoutMs`) for PostgreSQL to accept queries: it initialises slowly on a fresh tmpfs. */
export async function connectWithRetry(env: NodeJS.ProcessEnv, timeoutMs = 60_000): Promise<pg.Pool> {
  const pool = new pg.Pool({
    host: env["DB_HOST"] ?? "postgres",
    user: env["DB_USER"] ?? "portal",
    password: env["DB_PASSWORD"],
    database: env["DB_NAME"] ?? "nordvik",
    max: 5,
  });
  // An idle client can error when the database restarts; without a listener that would crash the process.
  pool.on("error", (err) => console.error("idle database client error:", err.message));
  const deadline = Date.now() + timeoutMs;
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
