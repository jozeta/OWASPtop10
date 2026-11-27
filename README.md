# OWASPtop10

A presenter app for **teaching the OWASP Top 10 (2021) to developers** with live, real attacks.
You run it on your own machine with Docker and walk a room through each category. The attacks
break into **Nordvik**, a fictional Nordic company whose web shop, customer portal, intranet and
internal services run as genuinely vulnerable containers. Each attack is then explained and fixed
on screen.

> ⚠️ **Intentionally vulnerable.** The Nordvik containers contain real, exploitable
> vulnerabilities, including remote code execution and reverse shells. They run on an offline Docker
> network, and every port is published on `127.0.0.1` only. Never change that, and never run the
> stack on a shared or exposed machine.

**Version:** 0.1.0 · **Status:** designed, not built yet. Started 2026-11-27. The full design is in
[docs/superpowers/specs/2026-11-27-owasptop10-design.md](docs/superpowers/specs/2026-11-27-owasptop10-design.md).

It is the presenter's companion to [owasp-lab](../owasp-lab), a self-study hacking lab. OWASPtop10
is built for explaining attacks in front of an audience.

## What's new

### 0.1.0

- Project created, and the design agreed (scope, architecture, look). Older versions are listed in
  [CHANGELOG.md](CHANGELOG.md).

## What it will do

- **All ten 2021 categories at full depth.** Category → vulnerability → variant, about 90 variants
  in all. For example, A03 Injection covers:
  - SQL injection: login bypass, error-based, UNION enumeration from the version down to password
    hashes, boolean- and time-blind, second-order, sqlmap, and stacked queries to RCE;
  - XSS: reflected, stored and DOM-based;
  - command injection: appending commands, blind, code execution, and a full **reverse shell**.
- **Each variant is a five-step story:** What → Demo → Why → Fix → Recap, moved with the arrow keys.
- **Vulnerable / Naive fix / Fixed switch:** the same attack works, then the naive fix gets bypassed
  live, then the real fix stops both. The Fix step shows the real code diff.
- **Victim and Attacker side by side:** the real Nordvik system on the left and a **real attacker
  terminal** on the right. A trace strip shows what the server ran: SQL, shell commands, outgoing
  requests, opened connections.
- **Automated victims** (a real headless browser) for attacks that need a second person: an admin
  whose cookie gets stolen, a user who opens a phishing or CSRF page. A local mailbox catches reset
  emails.
- **Nothing to type:** every command and payload has a copy button. Terminal commands also have
  **Send to terminal**.
- **Presenter tools:** Reset (per variant, per system or everything), projector mode and keyboard
  shortcuts.
- **Look:** "Birch Paper", a clean, light Nordic design with custom icons per category, built on
  the Låda Glass design system.

## Requirements

- Docker Desktop. The presenter's machine is Apple Silicon with 64 GB; x86-64 images are built too.
- A Chromium-based browser (Microsoft Edge or Google Chrome) for presenting.
- Node.js 24 or later, only for development and the tests.

## Installation

Not built yet. The planned start is:

```sh
docker compose up                       # presenter app + Nordvik core + attacker + victim
docker compose --profile a06 up         # add a category's heavy services (e.g. the Java target)
```

and then you open the presenter app at its `127.0.0.1` address.

## Configuration

(More settings are planned: published ports, which category profiles to start, the victim bot's
schedule, projector mode.)

| Setting | Default | What it does |
| --- | --- | --- |
| `DOCKER_SOCKET_GID` | `0` | The group id of the Docker socket, added to the resetter's non-root user so it can restart demo containers. Docker Desktop's socket is `root:root`, hence `0`. On a Linux host, set it to `stat -c %g /var/run/docker.sock`. |

## How to

(Planned how-tos: present a category, reset after a reverse shell, start a category's extra
services, play the victim yourself instead of the bot.)

## Tests

```sh
npm test            # node --test (built-in runner)
npm run lint        # ESLint, including the unsafe-DOM rule
```

Planned: three test tiers. Fast tests for the presenter app run on every push. Variant tests prove
that each attack works on Vulnerable, the bypass works on Naive and both fail on Fixed. Browser
and containment tests run against the full stack, locally and in a nightly or manual CI job.

## License

MIT. See [LICENSE](LICENSE).
