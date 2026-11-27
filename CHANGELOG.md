# Changelog

All notable changes to OWASPtop10 are listed here, newest first.

## Unreleased

- Attacker box: a Kali container (ttyd, tmux, sqlmap, netcat, curl) shown as a web terminal in the
  presenter's Attacker pane. Send to terminal types a lesson command into it without pressing Enter.
  The terminal and its keys service listen only on the attacker's address on the `front` network, so
  the targets cannot reach them; the container refuses to start without that address. ttyd also
  checks the WebSocket origin. Runtime containment tests cover the targets' view of the attacker.
- Reset works: the presenter's Reset restarts a variant's system (database first, so it reseeds)
  and waits until it is healthy again. A second Reset while one runs is refused. The resetter only
  ever restarts containers labelled `nordvik.resettable=true` in this Compose project, and runs as a
  non-root user (`DOCKER_SOCKET_GID` sets the socket's group).
- Nordvik customer portal (Express and PostgreSQL, seeded customers and invoices) and intranet
  (PHP on Apache, staff directory) skeletons, both contained with no added capabilities. No
  vulnerabilities in them yet.
- The presenter has its Birch Paper look: warm paper, a light Source Serif 4 headline (self-hosted),
  fjord-blue and lingonberry accents, line icons for all ten categories, a Nordvik logo and a fjord
  illustration. Light or dark follows the system.
- Presenter client: ← → move between steps, 1/2/3 switch the victim between Vulnerable, Naive fix
  and Fixed, Copy and Send-to-terminal on every command, a live trace strip, Reset with an in-page
  confirmation, and projector mode (P) for larger type.

- Design agreed: a presenter app with real attacks on a containerised fictional company,
  all ten categories at full depth (see docs/superpowers/specs/).

## 0.1.0 (2026-11-27)

- Project created.
