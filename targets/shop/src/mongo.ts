import { MongoClient } from "mongodb";
import type { Collection } from "mongodb";

/** A Nordvik Club member (targets/shop/db/club-init.js). The code is plaintext on purpose (see the seed). */
export interface Member {
  member: string;
  code: string;
  name: string;
  tier: string;
  points: number;
  vouchers: { code: string; text: string }[];
}

/**
 * Connects to the club database and waits (up to `timeoutMs`) for MongoDB to accept the shop's
 * credentials: on a fresh tmpfs the image first runs its seed on a localhost-only server.
 */
export async function connectMongo(env: NodeJS.ProcessEnv, timeoutMs = 60_000): Promise<{ client: MongoClient; club: Collection<Member> }> {
  const host = env["MONGO_HOST"] ?? "mongo";
  const dbName = env["MONGO_DB"] ?? "club";
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // Credentials as options, not in the URL, so they never show up in a logged connection string.
    const client = new MongoClient(`mongodb://${host}:27017/${dbName}`, {
      auth: { username: env["MONGO_USER"] ?? "shop", password: env["MONGO_PASSWORD"] },
      authSource: dbName,
      serverSelectionTimeoutMS: 2000,
    });
    try {
      await client.connect();
      const db = client.db(dbName);
      await db.command({ ping: 1 });
      return { client, club: db.collection<Member>("members") };
    } catch (err) {
      await client.close().catch(() => undefined);
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
