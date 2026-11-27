# Changelog

All notable changes to OWASPtop10 are listed here, newest first.

## Unreleased

## 0.2.0 (2026-11-27)

The foundation: the contained stack, the presenter app and the first live variant.

- First lesson: **A03 SQL injection, "Logging in without a password"**. The five steps are
  written for developers. Why quotes the vulnerable line, and Fix explains bound parameters and why
  the naive blocklist falls to `admin' #`. Recap links CWE-89 and the OWASP cheat sheet. The Demo
  has the payloads for the Victim pane and a `curl` for the attacker terminal.
- Nordvik shop (Express and MySQL, seeded customers and products) with the login bypass in three
  modes: Vulnerable (string-built SQL), Naive fix (a `--` blocklist, bypassed with `#`) and Fixed
  (bound parameters). Every query it runs shows in the trace strip.
- Attacker box: a Kali container (ttyd, tmux, sqlmap, netcat, curl) shown as a web terminal in the
  presenter's Attacker pane. Send to terminal types a lesson command into it without pressing Enter.
  The terminal and its keys service listen only on the attacker's address on the `front` network, so
  the targets cannot reach them; the container refuses to start without that address. ttyd also
  checks the WebSocket origin. Runtime containment tests cover the targets' view of the attacker.
  Its base image is pinned by digest.
- Reset works: the presenter's Reset restarts a variant's system (database first, so it reseeds)
  and waits until it is healthy again. A second Reset while one runs is refused. The resetter only
  ever restarts containers labelled `nordvik.resettable=true` in this Compose project, and runs as a
  non-root user (`DOCKER_SOCKET_GID` sets the socket's group).
- Nordvik customer portal (Express and PostgreSQL, seeded customers and invoices) and intranet
  (PHP on Apache, staff directory) skeletons, both contained with no added capabilities. No
  vulnerabilities in them yet.
- Contained Compose stack: only the gateway publishes ports, all on `127.0.0.1`; the `front`,
  `nordvik` and `control` networks are internal; every target and database is read-only with
  `tmpfs` scratch, no new privileges and no capabilities. The gateway checks the Host header on the
  presenter and terminal ports, and the WebSocket Origin on the terminal.
- The presenter has its Birch Paper look: warm paper, a light Source Serif 4 headline (self-hosted),
  fjord-blue and lingonberry accents, line icons for all ten categories, a Nordvik logo and a fjord
  illustration. Light or dark follows the system.
- Presenter client: ← → move between steps, 1/2/3 switch the victim between Vulnerable, Naive fix
  and Fixed, Copy and Send-to-terminal on every command, a live trace strip, Reset with an in-page
  confirmation, and projector mode (P) for larger type.
- Presenter server: home page with the ten categories, category and variant pages, About page with
  the version, a strict Content-Security-Policy, and a separate internal trace intake that accepts
  only valid events for known variants.
- The Fix step's diff no longer shows a blank line between every line of code.
- Tests in four tiers: unit tests, the static containment test (both on every push), stack tests
  and Chromium browser tests against the running stack (nightly or on demand in CI).
- Dependabot also keeps the Docker base images and the Compose images up to date.
- Design agreed: a presenter app with real attacks on a containerised fictional company,
  all ten categories at full depth (see docs/superpowers/specs/).

## 0.1.0 (2026-11-27)

- Project created.
