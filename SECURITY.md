# Security Policy

## What counts as a security problem here

OWASPtop10 is **intentionally vulnerable**. The Nordvik targets (`targets/**`) contain real,
exploitable flaws in their `vulnerable` and `naive` modes, and that is the point of the project.
Those flaws are not security bugs.

The only supported deployment is the Docker Compose stack in this repository, on a single-user
machine, with every port published on `127.0.0.1`. Within that deployment, anything that lets an
attack **escape** is a security bug:

- reaching the internet, the host or another machine from a target or the attacker box;
- reaching the Docker socket, the resetter or the presenter's public listener from a target;
- a port published on anything but loopback;
- a vulnerability in the presenter app itself (XSS through trace events or lesson rendering,
  CSRF on Reset or Send to terminal, and so on);
- a Reset that leaves a compromise behind, or a resetter that restarts anything beyond this
  project's labelled containers.

## Reporting a vulnerability

The repository is private. Please report problems directly to the owner rather than in an issue.
If it is ever published on GitHub, use the repository's **Security** tab → **Report a
vulnerability** instead, and **do not open a public issue**. Include what you found, how to
reproduce it, and the impact you expect.

This is a personal project maintained in spare time. You can expect an acknowledgement within a
week, and fixes as soon as practical.

## Supported versions

Only the latest version on the `main` branch receives security fixes.

## Threat model

### Assets

- The presenter's machine: its files, its network and its Docker Engine (whoever controls the Docker
  socket controls the host).
- Other machines on the presenter's network (the lab must never be reachable from them, nor reach
  them).
- The integrity of the presenter app: what the audience sees must be what the targets really did,
  and Reset must really restore the lab.

### Untrusted input

- **Everything a target sends.** After a demo, assume an attacker controls every Nordvik container.
  That covers trace events posted to the presenter's trace intake and any HTML a target serves into
  the Victim pane. Output in the attacker terminal is untrusted too: it shows what targets answered.
- **The attacker box is operator-controlled, not untrusted.** It is the presenter's own tool: only
  the presenter types into it (directly or with Send), and it runs only the lessons' commands
  against the targets. It sits on `front` with the presenter's public app, so from its shell you can
  reach `10.67.0.10:8080` directly, past the gateway's Host and Sec-Fetch-Site checks, and forge
  any `Origin`. That lets it do what the presenter page can: start a Reset (`POST /api/reset`) and
  type into its own terminal (`POST /api/terminal/send`). It can't reach the resetter or the Docker
  socket (`control`), the host or the internet. This is accepted because the box has no more power
  than the person at the keyboard, and the targets, which are untrusted, can't reach `front` at all.
  A later lesson that runs untrusted payloads on the attacker box (for example a reverse shell a
  target opens into it, or a downloaded tool) would need `front` split first: one network for
  gateway↔presenter, another for gateway↔attacker and presenter↔keys service.
- **The trace intake accepts forged events by design.** Targets and the attacker box can all post to
  `10.68.0.10:8079/api/trace`. The presenter validates each event (schema, size, kind), accepts it
  only for a known variant and only when the event's service owns that variant, and renders it as
  text. It cannot tell who on the `nordvik` network sent it, so a forged event can put misleading
  text in the trace strip. It can't run script or reach anything else.
- Requests from the presenter's browser, which also has the targets' pages open on other
  `127.0.0.1` ports (same site, different origin).
- **Cookies of other local apps.** Every port on `127.0.0.1` shares the browser's cookie jar, so
  cookies another local app sets for `127.0.0.1` are sent to the Nordvik targets too, where a demo
  payload could read them. Present from a dedicated browser profile used only for the lab. Giving
  the targets their own host names (`*.nordvik.localhost`) is decided before the lessons that steal
  cookies with XSS.
- Lesson content (`content/**`) is trusted: it comes from this repository only.

### Trust boundaries

Four Docker networks, all but `edge` `internal: true` (no internet, no route to the host):

| Network | Subnet | Members |
| --- | --- | --- |
| `edge` | Docker default | `gateway` only. Its ports are published on `127.0.0.1`. |
| `front` | `10.67.0.0/24` | `gateway`, `presenter` (public app, `10.67.0.10:8080`), `attacker` (ttyd `:7681` and the keys service `:7001`, both on `10.67.0.20` only) |
| `nordvik` | `10.68.0.0/24` | the targets and their databases, `attacker`, `gateway`, `presenter` (trace intake only, `10.68.0.10:8079`) |
| `control` | `10.66.0.0/24` | `presenter` and `resetter` (`10.66.0.20:7000`) only |

The three internal networks are created with `com.docker.network.bridge.inhibit_ipv4`: the Docker
host gets no address on their bridges. `internal: true` alone removes the route beyond the subnet,
but not the bridge's own gateway address, so without it a container could still connect to any
service listening on the host (on Linux, or the Docker Desktop VM). The runtime containment test
checks both a listener on the test machine and one in the Docker host's network namespace.

- **Browser → gateway.** The gateway is the only container with published ports. On **every** port
  (the presenter 8080, the targets 8081 to 8083 and the terminal 8090) it requires
  `Host: 127.0.0.1:<port>` against DNS rebinding and refuses requests another site starts
  (`Sec-Fetch-Site: cross-site`). DNS rebinding of the target ports is not accepted: a rebinding
  page or any other site can't drive the vulnerable targets. The one exception is on the presenter
  port: a top-level navigation to a document (`Sec-Fetch-Mode: navigate` with
  `Sec-Fetch-Dest: document`, a followed link) is let through, because framing is still stopped by
  `frame-ancestors 'none'` and state-changing POSTs by the Origin check. The target and terminal
  ports refuse even links. The presenter and terminal ports also refuse clients from `nordvik` and
  `control`. The terminal port refuses any WebSocket `Origin` other than its own, and sends
  `Content-Security-Policy: frame-ancestors http://127.0.0.1:<PRESENTER_PORT>` on every answer:
  inside a frame the terminal's WebSocket carries the terminal's own Origin, so only
  frame-ancestors stops another page from framing the live shell (clickjacking).
- **Gateway → upstreams.** nginx proxies only to literal fixed addresses (presenter `10.67.0.10`,
  shop `10.68.0.11`, portal `10.68.0.12`, intranet `10.68.0.13`, attacker `10.67.0.20`) and has no
  resolver, so it never looks a name up: the gateway is the one container on the non-internal
  `edge` network, and a target name looked up while that target restarts could otherwise go to
  outside DNS. The containment test checks every `proxy_pass` against the Compose addresses.
- **Targets → databases.** The shop's MySQL and the Nordvik Club's MongoDB (`mongo`, for the NoSQL
  injection lesson) and the portal's PostgreSQL sit on `nordvik` only, with dynamic addresses and
  no published ports. Each runs as its image's own user (uid 999) on a read-only root with its data
  on `tmpfs`, no capabilities and `no-new-privileges`, and is restarted (and so reseeded) before
  its app on Reset. MongoDB requires authentication from the network: the shop logs in as a
  `readWrite` user of the `club` database only; the root user exists for the image's first-run seed.
  All their passwords are fake demo values.
- **The portal's Postgres superuser.** The portal opens a second connection pool as the Postgres
  superuser, for a reports feature that a later stacked-queries lesson will use; no shipped lesson
  uses it yet (`sqli-stacked-rce` is paused). If that lesson ships, code running as the superuser
  (including a shell started from Postgres) runs inside the `postgres` container, which has the
  same containment as every other target: `nordvik` only, read-only root, `tmpfs` scratch, no
  capabilities, no route to the host, the internet, `front` or `control`. It must be
  re-checked against `test/stack/containment-runtime.test.ts` when it ships.
- **Targets → presenter.** Targets reach only the trace intake. The presenter's public app listens on
  `front`, which no target joins.
- **Presenter page → presenter API.** Reset and Send to terminal require the presenter's exact
  `Origin` and a JSON body, so a target page in another tab or frame can't trigger them. The
  presenter's pages send `Referrer-Policy: same-origin`: under `no-referrer`, browsers that follow
  the Fetch spec send `Origin: null` on POSTs, which the check would refuse.
- **Victim frame → presenter window.** The Victim frame is sandboxed with
  `allow-scripts allow-forms allow-same-origin allow-popups` and no top-navigation token, so a
  target page can't navigate the presenter away. `allow-same-origin` keeps the target's own origin
  (its cookies work); it is another origin than the presenter's, so it gives no access to it.
- **Presenter → resetter → Docker socket.** The resetter has the only Docker socket mount and one
  endpoint (`POST /reset`, on `control`). It restarts only containers labelled
  `nordvik.resettable=true` **and** belonging to its own Compose project, checked in the Engine
  query and again on each result, and runs as a non-root user with the socket's group. It checks at
  startup and in its healthcheck that it can use the socket, so a wrong group fails visibly.
- **Presenter → attacker keys service.** Send to terminal only types validated text into the
  terminal (no control characters, so no Enter); the presenter runs it by pressing Enter.

### Top risks

- **A target escapes to the host or the network.** Guarded by the internal networks, loopback-only
  ports, read-only root file systems with `tmpfs` scratch space, `no-new-privileges`, all
  capabilities dropped (only the attacker box gets `NET_RAW`/`NET_ADMIN`, for sniffing on the lab
  network), and non-root users. `test/containment` checks the Compose file on every push and
  `test/stack/containment-runtime.test.ts` checks the running stack.
- **A compromised target reaches the Docker socket.** Only the resetter mounts it, it sits on
  `control` (which targets can't reach) and it does nothing but restart this project's labelled
  containers.
- **Trace or target content becomes script in the presenter.** Server pages escape everything by
  default, the client writes trace rows with `textContent`, lesson Markdown escapes raw HTML, and a
  strict CSP (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`)
  backs that up. Targets are framed on their own origins.
- **A target page drives the presenter, or another site drives a target (CSRF, clickjacking,
  rebinding).** Origin checks on every state-changing API, `frame-ancestors 'none'` on the presenter
  and `frame-ancestors` limited to the presenter on the terminal, the sandboxed Victim frame, and
  the gateway's Host, Origin and Sec-Fetch-Site checks on every port.
- **A redirect turns the presenter's health check into a request elsewhere.** Health probes use
  `redirect: "error"`: a target that answers with a redirect counts as not running.
- **The gateway is the one container with a non-internal network.** It runs nginx as an unprivileged
  user, read-only, with every capability dropped, and proxies only to fixed upstream addresses
  without resolving any name. Every base image is pinned by digest.
