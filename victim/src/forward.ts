// Loopback forwarders inside the victim's container: 127.0.0.1:<SHOP_PORT> → the shop,
// 127.0.0.1:<PORTAL_PORT> → the portal, 127.0.0.1:<COLLECTOR_PORT> → the collector, and so on for the
// intranet and Fjordpost Mail (server.ts lists them). So the bot's
// Chromium uses the same URLs as the presenter's browser (the same Host, the same cookie domain, the
// same payloads), and the gateway, which refuses nordvik sources on the collector's port, is never in
// the way.
import { connect, createServer } from "node:net";
import type { Server } from "node:net";

export interface Route {
  listen: number;
  to: { host: string; port: number };
}

const IDLE_MS = 60_000;

function forward(route: Route): Server {
  // Half-open on both legs, so a client that finishes sending (FIN) still gets the whole answer.
  // A leg that closes ends the other (flushing what it still holds); one that fails or idles for a
  // minute takes both down.
  return createServer({ allowHalfOpen: true }, (client) => {
    const upstream = connect({ port: route.to.port, host: route.to.host, allowHalfOpen: true });
    const kill = () => {
      client.destroy();
      upstream.destroy();
    };
    for (const [leg, other] of [[client, upstream], [upstream, client]] as const) {
      leg.setTimeout(IDLE_MS, kill);
      leg.on("error", kill).on("close", () => other.end());
    }
    client.pipe(upstream);
    upstream.pipe(client);
  });
}

/** Starts one listener per route, on 127.0.0.1 only. Resolves to a function that stops them all. */
export async function startForwarders(routes: Route[]): Promise<() => void> {
  const servers: Server[] = [];
  const stop = () => {
    for (const s of servers) s.close();
  };
  try {
    for (const route of routes) {
      const server = forward(route);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(route.listen, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
      servers.push(server);
    }
  } catch (err) {
    stop();
    throw err;
  }
  return stop;
}
