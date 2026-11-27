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

- **Everything a target or the attacker box sends.** After a demo, assume an attacker controls every
  Nordvik container and the attacker box. That covers trace events posted to the presenter's trace
  intake, any HTML a target serves into the Victim pane, and the output in the terminal.
- **The trace intake accepts forged events by design.** Targets and the attacker box can all post to
  `10.68.0.10:8079/api/trace`. The presenter validates each event (schema, size, kind), accepts it
  only for a known variant and only when the event's service owns that variant, and renders it as
  text. It cannot tell who on the `nordvik` network sent it, so a forged event can put misleading
  text in the trace strip. It can't run script or reach anything else.
- Requests from the presenter's browser, which also has the targets' pages open on other
  `127.0.0.1` ports (same site, different origin).
- Lesson content (`content/**`) is trusted: it comes from this repository only.

### Trust boundaries

Four Docker networks, all but `edge` `internal: true` (no internet, no route to the host):

| Network | Subnet | Members |
| --- | --- | --- |
| `edge` | Docker default | `gateway` only. Its ports are published on `127.0.0.1`. |
| `front` | `10.67.0.0/24` | `gateway`, `presenter` (public app, `10.67.0.10:8080`), `attacker` (ttyd `:7681` and the keys service `:7001`, both on `10.67.0.20` only) |
| `nordvik` | `10.68.0.0/24` | the targets and their databases, `attacker`, `gateway`, `presenter` (trace intake only, `10.68.0.10:8079`) |
| `control` | `10.66.0.0/24` | `presenter` and `resetter` (`10.66.0.20:7000`) only |

- **Browser → gateway.** The gateway is the only container with published ports. On the presenter
  (8080) and terminal (8090) ports it refuses clients from `nordvik` and `control`, and requires
  `Host: 127.0.0.1:<port>` against DNS rebinding. The terminal port also refuses any WebSocket
  `Origin` other than its own.
- **Targets → presenter.** Targets reach only the trace intake. The presenter's public app listens on
  `front`, which no target joins.
- **Presenter page → presenter API.** Reset and Send to terminal require the presenter's exact
  `Origin` and a JSON body, so a target page in another tab or frame can't trigger them.
- **Presenter → resetter → Docker socket.** The resetter has the only Docker socket mount and one
  endpoint (`POST /reset`, on `control`). It restarts only containers labelled
  `nordvik.resettable=true` **and** belonging to its own Compose project, checked in the Engine
  query and again on each result, and runs as a non-root user with the socket's group.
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
- **A target page drives the presenter (CSRF, clickjacking, rebinding).** Origin checks on every
  state-changing API, `frame-ancestors 'none'`, and the gateway's Host and Origin checks.
- **The gateway is the one container with a non-internal network.** It runs nginx as an unprivileged
  user, read-only, with every capability dropped, and proxies only to fixed upstreams.
