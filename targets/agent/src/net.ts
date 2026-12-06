// The agent's HTTP client (A08 unsigned-update, R7, T1-C2): every request to the portal goes through the network the
// laptop is on, the hotel Wi-Fi's proxy (AGENT_PROXY, the attacker's wifi.py). Plain HTTP is sent to the proxy as an
// absolute-form request with node:http, as a browser or Node's own proxy support sends it (fetch would tunnel it with
// CONNECT, which the Wi-Fi refuses); HTTPS goes through a CONNECT tunnel, and TLS is checked against the lab CA the
// agent was installed with, and only that CA, for the URL's host name. One request per connection (`Connection: close`),
// so the agent never keeps a Wi-Fi connection open. Each request has a time limit and a size limit on its answer.
import { request } from "node:http";
import type { ClientRequest, IncomingMessage } from "node:http";
import { connect as tlsConnect } from "node:tls";
import type { Socket } from "node:net";

export interface Proxy {
  host: string;
  port: number;
}

export interface Answer {
  status: number;
  body: Buffer;
}

export interface RequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: Buffer;
  /** The most the answer's body may be; a longer one fails the request. */
  limit: number;
  timeoutMs: number;
  /** The lab CA's certificate (PEM), the only one an HTTPS answer may chain to. */
  ca: string;
}

/** Reads an answer's body up to `limit` bytes; more fails. */
function readAnswer(res: IncomingMessage, limit: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        res.destroy(new Error(`the answer is larger than ${limit} bytes`));
        return;
      }
      chunks.push(c);
    });
    res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    res.on("error", reject);
  });
}

/** Sends `req` with the body and waits for the answer, failing at the deadline. */
function exchange(req: ClientRequest, opts: RequestOptions, cleanup: () => void): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => req.destroy(new Error("no answer in time")), opts.timeoutMs);
    req.on("response", (res) => {
      readAnswer(res, opts.limit).then(resolve, reject).finally(() => {
        clearTimeout(timer);
        cleanup();
      });
    });
    req.on("error", (err) => {
      clearTimeout(timer);
      cleanup();
      reject(err);
    });
    req.end(opts.body);
  });
}

/** Opens a CONNECT tunnel to `host:443` through the proxy. */
function tunnel(proxy: Proxy, host: string, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const req = request({ host: proxy.host, port: proxy.port, method: "CONNECT", path: `${host}:443`, headers: { host: `${host}:443` }, agent: false });
    const timer = setTimeout(() => req.destroy(new Error("the proxy did not answer in time")), timeoutMs);
    req.on("connect", (res, socket) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`the proxy refused the tunnel (${res.statusCode})`));
      } else resolve(socket);
    });
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end();
  });
}

/** One request to `url` through the proxy: plain HTTP as an absolute-form request, HTTPS through a tunnel. */
export async function viaProxy(proxy: Proxy, url: URL, opts: RequestOptions): Promise<Answer> {
  const headers = { ...opts.headers, host: url.host, connection: "close" };
  const method = opts.method ?? "GET";
  if (url.protocol === "http:") {
    const req = request({ host: proxy.host, port: proxy.port, method, path: url.href, headers, agent: false });
    return exchange(req, opts, () => {});
  }
  if (url.protocol !== "https:") throw new Error(`not an http or https URL: ${url.href}`);
  const raw = await tunnel(proxy, url.hostname, opts.timeoutMs);
  const secure = tlsConnect({ socket: raw, host: url.hostname, servername: url.hostname, ca: [opts.ca], minVersion: "TLSv1.2" });
  // A failed handshake reaches the request through its own socket listener; this keeps it from being unhandled first.
  secure.on("error", () => {});
  const req = request({ method, path: `${url.pathname}${url.search}`, headers, createConnection: () => secure });
  return exchange(req, opts, () => {
    secure.destroy();
    raw.destroy();
  });
}
