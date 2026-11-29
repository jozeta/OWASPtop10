import type { Server } from "node:net";

interface Io {
  log: (message: string) => void;
  error: (message: string) => void;
  exit: (code: number) => void;
}

const REAL_IO: Io = { log: console.log, error: console.error, exit: (code) => process.exit(code) };

/** Starts `server` on host:port. A failed bind (EACCES, EADDRINUSE, ...) is fatal: the portal never runs with a listener missing. */
export function listenOrExit(server: Server, port: number, host: string, label: string, io: Io = REAL_IO): void {
  server.once("error", (err: NodeJS.ErrnoException) => {
    io.error(`${label}: cannot listen on ${host}:${port} (${err.code ?? err.message}); refusing to run.`);
    io.exit(1);
  });
  server.listen(port, host, () => io.log(`${label} on ${host}:${port}`));
}
