# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A presenter app for teaching the OWASP Top 10 (2021) to developers with **real attacks** on
"Nordvik", a fictional Nordic company running as intentionally vulnerable Docker containers. The
approved design is
[docs/superpowers/specs/2026-11-27-owasptop10-design.md](docs/superpowers/specs/2026-11-27-owasptop10-design.md).
Read it before planning or building anything. It holds the variant catalogue, the architecture, the
containment rules and the build order.

Reference only: the old ASP.NET site at
`/Users/zeta/Library/Mobile Documents/com~apple~CloudDocs/Code/VisualStudio/OWASP` (2013 list; we
reuse its structure: ten category cards, a table of contents, an About page). The sibling
`~/Desktop/code/owasp-lab` is a different product, a self-study lab. Don't merge the two.

Status: designed, nothing built yet (the scaffold's `src/index.js` is a placeholder).

## Shape (planned)

- **Structure:** category → vulnerability → variant (about 90 variants). Each variant is a
  five-step story (What → Demo → Why → Fix → Recap) with a **Vulnerable / Naive fix / Fixed** switch.
  The mode is in the URL (`/v/<variant>/<mode>/…`).
- **Docker Compose stack:**
  - `presenter`: Node ≥ 24, TypeScript run natively (erasable syntax only: no `enum`/`namespace`),
    Express 5, server-rendered pages with a small TS client.
  - Nordvik targets, each in the stack its vulnerability needs:
    - `shop`: Node + MySQL;
    - `portal`: Node + Postgres;
    - `intranet`: PHP + Apache;
    - `internal-api`;
    - `legacy-java`: Log4j;
    - `metadata` on `169.254.169.254`.
  - `attacker`: real tools and a web terminal.
  - `victim`: a headless-Chromium bot.
  - `mail`: a mail catcher.
  - `resetter`: the only container with the Docker socket.
  - Heavy services sit behind per-category Compose profiles.
- **Layout (planned):**
  - `presenter/`: the presenter app;
  - `targets/<system>/`: the Nordvik systems;
  - `content/<category>/<vulnerability>/<variant>.md`: the lessons. Commands go in fenced blocks
    tagged `victim`, `attacker-terminal` or `attacker-web`, which drive the copy and Send-to-terminal
    buttons;
  - `test/`;
  - `vendor/`: Låda Glass and self-hosted fonts.
  - `presenter/client/`: the browser modules (TypeScript); `npm run build:client` emits them to the
    gitignored `presenter/public/js/`, keeping the repo-relative paths, so the entry is
    `/js/presenter/client/main.js`. `presenter/public/{css,icons,img}` hold the look.
- **Look:** "Birch Paper", Låda Glass light tokens (`design=family`, light default): warm
  off-white, hairlines, a self-hosted serif headline, lingonberry and fjord-blue accents, a dark
  terminal, and custom SVG icons per category. The chosen mockup is under `.superpowers/brainstorm/`
  (gitignored, local only).
- **Supported presenting browser:** Chromium (Edge or Chrome).

## Commands

Today (scaffold):

```sh
npm install
npm test            # node --test (built-in runner)
npm run lint        # ESLint, including the unsafe-DOM rule
```

Planned: `docker compose up` (core), `docker compose --profile <category> up`, plus test scripts
for the variant, browser (Playwright, Chromium) and containment tiers. Update this section when
they exist.

## Rules specific to this repo

- **Vulnerable on purpose.** Code in `targets/**` for the `vulnerable` and `naive` modes is
  deliberately exploitable. Never "fix" it unless asked. Mark each such file or function
  `VULNERABLE ON PURPOSE: <category> <variant>`, put a `nosemgrep` comment with the reason on each
  vulnerable line (the folder is **not** excluded from scanning, so `fixed` code stays scanned), and
  record waivers in `.claude-standards`.
- **The presenter app is not vulnerable.** `presenter/**` follows the standards fully. Everything
  coming from targets (trace events, terminal output) is untrusted and rendered as text, never with
  `innerHTML`.
- **Containment is a hard invariant. Never weaken it without asking.**
  - Every published port binds to `127.0.0.1`.
  - Targets, victim and attacker sit on an `internal: true` network: no internet, no host route.
  - Target containers are read-only with `tmpfs` scratch space, `no-new-privileges` and minimal
    capabilities. Only `attacker` gets `NET_RAW`/`NET_ADMIN`.
  - Only `resetter` gets the Docker socket, and it can only restart containers labelled
    `nordvik.resettable=true` AND `com.docker.compose.project=$COMPOSE_PROJECT_NAME` (checked in the
    Engine filter and again on the response). Its only endpoint is `POST /reset` on `10.66.0.20:7000`
    (`control`); it runs as `node` with the socket's group (`DOCKER_SOCKET_GID`, default 0).
- **No fake demos.** Every variant has tests: the attack succeeds on Vulnerable, the bypass succeeds
  on Naive (the plain attack fails there), and both fail on Fixed. Write the failing test first.
- **Fake secrets** in seeds use obviously fake formats that secret scanners don't match (e.g.
  `DEMO-ACCESS-KEY-NOT-REAL`). Cracking wordlists are small and live in the repo.
- **Outdated dependencies** of targets are intentional. They get Dependabot ignore rules and recorded
  audit waivers. Keep the presenter app's dependencies current.
- **Lesson text** is English and code-level, for developers. Each variant links its CWE entry and
  OWASP Cheat Sheet.
- **CI:** fast tests on every push. The full stack (variants, browser, containment) runs nightly or
  on manual dispatch.

## Working agreements

- This repo follows the app standards in `~/Desktop/code/tools/standards/STANDARDS.md` (rule IDs,
  severities). `claude-check --repo .` checks it; decisions and reasoned waivers go in `.claude-standards`.
- Plan before building: agree on goals, scope and tech choices first, then implement in small,
  tested steps (failing test first).
- Never commit secrets. `.env` files are gitignored; commit only `.env.example` with placeholders.
- No third-party requests from the presenter app (self-host libraries and fonts in `vendor/`).
- Keep CI (`.github/workflows/ci.yml`) green; record user-visible changes under "Unreleased" in
  `CHANGELOG.md`.
- Version 0.1.0 (in `package.json`). Show it in the app (footer and About page, read from that
  file). Each finished category is a minor 0.x release, and 1.0 is all ten. Bump on every push that
  changes the app, and in the same commit move "Unreleased" under the new version and update the
  README's version and "What's new".
- The README stays detailed: what it is, installation, configuration and settings, how-tos, and
  screenshots in a grid with a caption under each.
- The repo is private. There is no GitHub remote yet. Don't push or create repos unless asked.
