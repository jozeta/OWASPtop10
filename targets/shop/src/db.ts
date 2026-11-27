import mysql from "mysql2/promise";

/** Creates the pool and waits (up to `timeoutMs`) for MySQL to accept queries: it initialises slowly on a fresh tmpfs. */
export async function connectWithRetry(env: NodeJS.ProcessEnv, timeoutMs = 60_000): Promise<mysql.Pool> {
  const pool = mysql.createPool({
    host: env["DB_HOST"] ?? "mysql",
    user: env["DB_USER"] ?? "shop",
    password: env["DB_PASSWORD"],
    database: env["DB_NAME"] ?? "nordvik",
    connectionLimit: 5,
  });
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
