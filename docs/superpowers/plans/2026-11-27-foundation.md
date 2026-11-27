# Foundation (0.2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the whole presenting pipeline end to end, proven by one real variant: A03 → SQL injection → login bypass on the Nordvik shop, in all three modes. The pipeline covers the contained Docker stack, the presenter app in the Birch Paper look, the Nordvik skeleton, the attacker terminal, trace, copy and send-to-terminal, the three-way switch, Reset, and all three test tiers.

**Architecture:** An npm-workspaces monorepo. The Compose stack has three networks: `edge` (normal bridge, only `gateway`), `nordvik` (internal: targets, databases, attacker, presenter, gateway) and `control` (internal: presenter, attacker, resetter). An nginx `gateway` publishes every browser-facing origin on `127.0.0.1` and proxies to the offline services. The presenter is Express 5 with server-rendered TypeScript templates and a small compiled TS client. Targets mount each variant at `/v/<variant>/<mode>/` and send trace events to the presenter's internal-only listener.

**Tech Stack:** Node ≥ 24 (native type stripping), TypeScript (typecheck only on the server, compiled for the browser), Express 5, mysql2, pg, marked, diff, nginx, Kali rolling + ttyd + tmux, Docker Compose, `node --test`, Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-11-27-owasptop10-design.md`. Read it before any task.

## Global Constraints

- Node ≥ 24; `"engines": { "node": ">=24" }`; CI on Node 24. Server TS runs natively: **erasable syntax only** (no `enum`, `namespace`, parameter properties), `import type` for types, relative imports with explicit `.ts` extensions. Node won't strip types under `node_modules`, so workspace packages must resolve through their real path, which npm workspace symlinks do.
- Check the official docs, not memory, for Express 5 (path syntax, async errors), Docker Compose (`internal`, `read_only`, `tmpfs`, `cap_drop`), ttyd, nginx WebSocket proxying and Playwright.
- **Containment (hard invariant):** every published port is `127.0.0.1:<host>:<container>` and only on `gateway`. `nordvik` and `control` are `internal: true`. Every target and database is `read_only: true` with `tmpfs` scratch, `security_opt: ["no-new-privileges:true"]`, `cap_drop: [ALL]` (any `cap_add` must be listed in the containment test's allowlist), and the label `nordvik.resettable: "true"`. Only `resetter` mounts `/var/run/docker.sock`. Only `attacker` gets `NET_RAW`/`NET_ADMIN`.
- Fixed addresses on `control` (subnet `10.66.0.0/24`): attacker `10.66.0.10` (keys service `:7001`), resetter `10.66.0.20` (`:7000`).
- Host ports (env, defaults): `PRESENTER_PORT=8080`, `SHOP_PORT=8081`, `PORTAL_PORT=8082`, `INTRANET_PORT=8083`, `TERMINAL_PORT=8090`. The browser-facing origin of each is `http://127.0.0.1:<port>`.
- The presenter app follows the standards: untrusted data is rendered as text (server: the auto-escaping `html` tag; client: `textContent`), no `innerHTML`, no inline scripts, no third-party requests.
- Vulnerable code: every `vulnerable.ts`/`naive.ts` starts with `// VULNERABLE ON PURPOSE: A03 sqli-auth-bypass` and each vulnerable line has `// nosemgrep: <rule-id> -- intentional demo vulnerability`.
- Fake secrets in compose and seeds use obviously fake values, e.g. `nordvik-demo-not-secret`, with `# secret-scan:allow` on the line.
- Commits: stage only your own files, use plain imperative messages, and never add AI attribution.
- Copy and labels: English, sentence case. Category names exactly as in OWASP 2021 (Task 3).

## Review Focus

1. **A Nordvik service is down or its profile isn't started.** The variant page shows a clear "isn't running" state with a copyable `docker compose up -d <service>`, never a blank or broken frame. Test: Task 4 (`renders the not-running state`), Task 8 (stack).
2. **Shortcuts while typing or with modifiers.** A keypress in an input, a contenteditable or with ⌘/Ctrl/Alt held (⌘R, ⌘C) never changes step or triggers Reset. Test: Task 5 (`shouldHandleShortcut`).
3. **Hostile data from a compromised target.** HTML in trace detail, oversized or malformed events, events forged from a browser on the shop origin: rendered as text, rejected, and unreachable from the public port. A forged same-site POST to `/api/reset` is refused. Test: Tasks 2 and 4.
4. **Reset pressed twice, or during a slow MySQL reseed.** Exactly one reset runs, the second gets 409 "already resetting", and the page recovers when the target is healthy again. Test: Task 9.
5. **Clipboard refused.** The command text gets selected and the button reads "Press ⌘C" (Ctrl+C off macOS). It never fails silently. Test: Task 11.

---

## File structure

```
package.json                 root: workspaces, scripts, version (single source)
tsconfig.json                server typecheck (noEmit, allowImportingTsExtensions, erasableSyntaxOnly, strict)
eslint.config.js             + typescript-eslint; no-unsanitized kept
docker-compose.yml
gateway/nginx.conf
packages/trace/src/{types.ts,validate.ts,client.ts}     shared by presenter and Node targets
presenter/src/
  config.ts  app.ts  server.ts  html.ts  security.ts  health.ts  reset.ts  terminal.ts  diff.ts
  catalog/categories.ts
  content/{parse.ts,load.ts,render.ts}
  trace/{store.ts,routes.ts}
  views/{layout.ts,home.ts,category.ts,variant.ts,about.ts}
presenter/shared/urls.ts      imported by server and client
presenter/client/{tsconfig.json,main.ts,shortcuts.ts,deck.ts,switch.ts,copy.ts,trace-panel.ts,reset.ts}
presenter/public/{css/app.css,icons/*.svg,img/*.svg}    js/ is build output (gitignored)
presenter/Dockerfile
targets/shop/{Dockerfile,db/init.sql,src/{server.ts,db.ts,views.ts,variants/index.ts,variants/sqli-auth-bypass/{vulnerable.ts,naive.ts,fixed.ts}}}
targets/portal/{Dockerfile,db/init.sql,src/server.ts}
targets/intranet/{Dockerfile,apache-ports.conf,www/{index.php,healthz.php},data/employees.php}
attacker/{Dockerfile,entrypoint.sh,keys.py}
resetter/{Dockerfile,src/{docker.ts,reset.ts,server.ts}}
content/A03/sql-injection/auth-bypass.md
vendor/lada-glass/2.5.0/   vendor/fonts/source-serif-4/
test/unit/  test/containment/  test/stack/  test/browser/  test/fixtures/content/
.github/workflows/{ci.yml,stack.yml}
```

---

### Task 1: Tooling and workspace skeleton

**Files:**
- Modify: `package.json`, `eslint.config.js`, `.github/workflows/ci.yml`, `.gitignore` (add `presenter/public/js/`)
- Create: `tsconfig.json`, `presenter/package.json`, `packages/trace/package.json`, `targets/shop/package.json`, `targets/portal/package.json`, `resetter/package.json`, `test/unit/smoke.test.ts`
- Delete: `src/index.js`, `test/index.test.js`

**Interfaces:**
- Produces: root scripts used by every later task:
  - `test`: `node --test "test/unit/**/*.test.ts"`
  - `test:containment`: `node --test "test/containment/**/*.test.ts"`
  - `test:stack`: `node --test --test-concurrency=1 "test/stack/**/*.test.ts"`
  - `test:browser`: `playwright test`
  - `typecheck`: `tsc -p tsconfig.json && tsc -p presenter/client/tsconfig.json --noEmit`
  - `build:client`: `tsc -p presenter/client/tsconfig.json`
  - `lint`: `eslint .`
  - `check`: `npm run lint && npm run typecheck && npm test && npm run test:containment`
  - `start`: `docker compose up --build`
- Workspace package names: `@nordvik/trace`, `presenter`, `shop`, `portal`, `resetter`. All are private, `"type": "module"`.

- [ ] **Step 1: Write the failing test** `test/unit/smoke.test.ts`: it imports `../../packages/trace/src/types.ts` and asserts `MODES` deep-equals `["vulnerable", "naive", "fixed"]`.
- [ ] **Step 2: Run it.** Run: `npm test`. Expected: FAIL (module not found).
- [ ] **Step 3: Set up the tooling.**
  - Workspaces, `engines`, the scripts above, and dev deps `typescript`, `typescript-eslint`, `@types/node`, `@types/express`, `@playwright/test`.
  - `tsconfig.json`: `strict`, `module`/`moduleResolution` `nodenext`, `target` `es2023`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`. It includes every `src/**`, `shared/**` and `test/**` folder except `presenter/client`.
  - ESLint: add `typescript-eslint` recommended for `**/*.ts`, and ignore `presenter/public/js/**`.
  - `ci.yml`: Node 24, `npm ci`, `npm run build:client`, `npm run check`. Pin actions to commit SHAs as `security.yml` does.
  - Create `packages/trace/src/types.ts` with `export const MODES = ["vulnerable", "naive", "fixed"] as const;`. The rest of the file comes in Task 2.
  - Delete the placeholder `src/index.js` and `test/index.test.js`.
- [ ] **Step 4: Run.** Run: `npm install && npm run lint && npm run typecheck && npm test`. Expected: all green, `pass 1`. (`test:containment` has no tests until Task 6.)
- [ ] **Step 5: Commit.** `git add` the files above, plus `package-lock.json` → `git commit -m "Set up TypeScript workspaces, lint, typecheck and CI on Node 24"`

### Task 2: Trace library (`@nordvik/trace`)

**Files:**
- Create: `packages/trace/src/types.ts` (extend), `packages/trace/src/validate.ts`, `packages/trace/src/client.ts`
- Test: `test/unit/trace-validate.test.ts`, `test/unit/trace-client.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const MODES = ["vulnerable", "naive", "fixed"] as const; export type Mode = typeof MODES[number];
  export const TRACE_KINDS = ["sql", "shell", "fetch", "session", "connection", "note"] as const;
  export type TraceKind = typeof TRACE_KINDS[number];
  export interface TraceEvent { service: string; variant: string; mode: Mode; kind: TraceKind; detail: string; at: number }
  export class TraceEventError extends Error {}
  export function parseTraceEvent(input: unknown): TraceEvent            // validate.ts; throws TraceEventError
  export type Tracer = (e: Omit<TraceEvent, "service" | "at">) => void
  export function createTracer(opts: { service: string; endpoint?: string; fetchImpl?: typeof fetch; timeoutMs?: number }): Tracer  // client.ts
  ```
- Limits: `service` and `variant` match `/^[a-z0-9-]{1,64}$/`; `detail` is a string of at most 4096 characters; `at` is a finite number; unknown keys are dropped.

- [ ] **Step 1: Write the failing tests.**
  - `parseTraceEvent` accepts a valid event and returns only the known keys.
  - It throws `TraceEventError` for each of: unknown `kind`, `mode: "admin"`, `variant: "../x"`, a `detail` of 4097 characters, `at: NaN`, `null`, an array.
  - `detail: "<img src=x onerror=alert(1)>"` is accepted unchanged. Escaping happens at render, not here.
  - `createTracer`, with a fake `fetchImpl`, POSTs JSON to `endpoint` with `content-type: application/json`, a body that includes `service` and a numeric `at`, and a 500 ms default timeout.
  - The tracer never throws or rejects when `fetchImpl` rejects or hangs past the timeout.
  - It's a no-op when `endpoint` is undefined.
- [ ] **Step 2: Run them.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `parseTraceEvent` and `createTracer`. The tracer fires and forgets, using `AbortSignal.timeout(timeoutMs ?? 500)` and catching everything.
- [ ] **Step 4: Run them.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the shared trace event library"`

### Task 3: Catalog and lesson content format

**Files:**
- Create: `presenter/src/catalog/categories.ts`, `presenter/src/content/parse.ts`, `presenter/src/content/load.ts`, `presenter/src/content/render.ts`, `presenter/src/html.ts`
- Create fixtures: `test/fixtures/content/A03/sql-injection/auth-bypass.md` (minimal valid), `test/fixtures/bad/*.md`
- Test: `test/unit/content-parse.test.ts`, `test/unit/content-render.test.ts`, `test/unit/html.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // html.ts
  export interface SafeHtml { readonly __html: string }
  export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml   // escapes values; SafeHtml and arrays of SafeHtml pass through
  export function raw(trustedHtml: string): SafeHtml                                     // only for render.ts output
  export function escapeHtml(s: string): string
  // catalog/categories.ts
  export type CategoryId = "A01"|"A02"|"A03"|"A04"|"A05"|"A06"|"A07"|"A08"|"A09"|"A10";
  export interface Category { id: CategoryId; name: string; summary: string; owaspUrl: string; icon: string /* "a01" … */ }
  export const CATEGORIES: readonly Category[]
  // content/parse.ts
  export const STEP_NAMES = ["What", "Demo", "Why", "Fix", "Recap"] as const; export type StepName = typeof STEP_NAMES[number];
  export const COMMAND_TARGETS = ["victim", "attacker-terminal", "attacker-web"] as const; export type CommandTarget = typeof COMMAND_TARGETS[number];
  export interface Command { where: CommandTarget; text: string }
  export interface Step { name: StepName; markdown: string; commands: Command[] }
  export type TargetService = "shop" | "portal" | "intranet";
  export interface VariantMeta { id: string; category: CategoryId; vulnerability: string; title: string; target: TargetService; entry: string; modes: Mode[]; cwe: string; cheatsheet: string; source: string }
  export interface Variant { meta: VariantMeta; steps: Step[] /* always 5, in STEP_NAMES order */ }
  export class ContentError extends Error { constructor(file: string, reason: string) }
  export function parseVariant(source: string, file: string): Variant
  // content/load.ts
  export interface CatalogEntry extends Category { variants: Variant[]; live: boolean }
  export async function loadCatalog(contentDir: string): Promise<CatalogEntry[]>   // all 10, CATEGORIES order
  // content/render.ts
  export function renderMarkdown(markdown: string): SafeHtml
  ```
- **Category names (exact):**
  - A01 Broken Access Control
  - A02 Cryptographic Failures
  - A03 Injection
  - A04 Insecure Design
  - A05 Security Misconfiguration
  - A06 Vulnerable and Outdated Components
  - A07 Identification and Authentication Failures
  - A08 Software and Data Integrity Failures
  - A09 Security Logging and Monitoring Failures
  - A10 Server-Side Request Forgery
- **`owaspUrl`:** `https://owasp.org/Top10/A0N_2021-<Name_With_Underscores>/`. A10's slug is `A10_2021-Server-Side_Request_Forgery_%28SSRF%29`. Summaries: one developer-level sentence each, written by the implementer.
- **One ID everywhere:** a variant's `id` is the same string in the content front matter, the shop's `VARIANTS` key, the URL paths and trace events (the first one is `sqli-auth-bypass`).
- **File format:**
  - Front matter is `key: value` lines between `---` lines. Required keys: `id`, `category`, `vulnerability`, `title`, `target`, `entry`, `modes` (comma-separated), `cwe`, `cheatsheet`, `source`.
  - Then exactly five `## ` headings, matching `STEP_NAMES` in order.
  - Fenced blocks whose info string is a `COMMAND_TARGETS` value become `Command`s of that step. Other fences (`sql`, `ts`) are ordinary code.

- [ ] **Step 1: Write the failing tests.**
  - `html`: ``html`<p>${"<b>"}</p>`.__html === "<p>&lt;b&gt;</p>"``; quotes and `&` are escaped; nested `SafeHtml` and arrays aren't double-escaped.
  - `CATEGORIES` has ten entries, in order, with the exact names above, and every `owaspUrl` starts with `https://owasp.org/Top10/`.
  - `parseVariant(fixture)` gives `meta.modes === ["vulnerable","naive","fixed"]`, 5 steps, and Demo `commands` deep-equals the fixture's victim and attacker-terminal commands, with trailing newlines trimmed.
  - Each bad fixture throws `ContentError`, and its message includes the file name and the reason:
    - a missing key;
    - an unknown `category`;
    - steps out of order;
    - only four steps;
    - an unknown mode;
    - an `id` not matching `/^[a-z0-9-]+$/`.
  - `loadCatalog(test/fixtures/content)` returns 10 entries, A03 `live: true` with one variant, and the other nine `live: false`.
  - `renderMarkdown` turns raw HTML in prose (`<script>x</script>`) into escaped text, renders a `victim` fence as `<figure class="cmd" data-where="victim">` with the escaped command and a `data-copy` button, and gives an `attacker-terminal` fence an extra `data-send` button.
- [ ] **Step 2: Run them.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `render.ts` uses `marked` with a renderer whose `html` hook returns escaped text and whose `code` hook emits the command figures. Command figures carry only escaped text, never attributes built from content beyond `data-where`.
- [ ] **Step 4: Run them.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the category catalog and the lesson content format"`

### Task 4: Presenter server: config, pages, security, trace, health

**Files:**
- Create: `presenter/src/{config.ts,app.ts,server.ts,security.ts,health.ts,diff.ts}`, `presenter/src/trace/{store.ts,routes.ts}`, `presenter/src/views/{layout.ts,home.ts,category.ts,variant.ts,about.ts}`, `presenter/shared/urls.ts`
- Test: `test/unit/presenter-config.test.ts`, `test/unit/presenter-pages.test.ts`, `test/unit/presenter-security.test.ts`, `test/unit/trace-store.test.ts`, `test/unit/diff.test.ts`

**Interfaces:**
- Consumes: Task 2 `parseTraceEvent`, `TraceEvent`, `Mode`; Task 3 `loadCatalog`, `renderMarkdown`, `html`.
- Produces:
  ```ts
  // config.ts
  export interface ServiceInfo { name: string; label: string; healthUrl: string; resetWith: string[] }   // shop → ["mysql"], portal → ["postgres"], intranet → []
  export interface Config { publicPort: number; internalPort: number; presenterOrigin: string; origins: Record<"shop"|"portal"|"intranet"|"terminal", string>;
    contentDir: string; targetsDir: string; resetterUrl: string; keysUrl: string; version: string; services: ServiceInfo[] }
  export function loadConfig(env: Record<string, string | undefined>, rootPackageJson: string): Config
  // shared/urls.ts
  export function victimUrl(origin: string, variant: string, mode: Mode, entry: string): string   // `${origin}/v/${variant}/${mode}/${entry}`
  // health.ts
  export function checkServices(services: ServiceInfo[], fetchImpl?: typeof fetch, timeoutMs?: number): Promise<Record<string, boolean>>
  // trace/store.ts
  export class TraceStore { add(e: TraceEvent): void; recent(variant: string): TraceEvent[]; subscribe(variant: string, fn: (e: TraceEvent) => void): () => void }  // 200 per variant, oldest dropped
  // diff.ts
  export interface DiffLine { type: "add" | "del" | "same"; text: string }
  export async function diffModes(sourceDir: string, from: Mode, to: Mode): Promise<DiffLine[]>   // files named `<mode>.*`
  // app.ts
  export interface Deps { config: Config; catalog: CatalogEntry[]; traces: TraceStore; health: () => Promise<Record<string, boolean>>;
    reset: (scope: ResetScope) => Promise<ResetResult>; sendKeys: (text: string) => Promise<void> }   // ResetScope/ResetResult from Task 9; stubs until then
  export function createPublicApp(deps: Deps): express.Express     // pages + /api/status, /api/reset, /api/terminal/send, GET /api/trace/:variant (SSE)
  export function createInternalApp(deps: Deps): express.Express   // POST /api/trace only
  ```
- Routes (public): `GET /`, `GET /c/:category`, `GET /v/:variant?step=1..5&mode=<mode>` (defaults: step 1, `vulnerable`), `GET /about`, `GET /healthz`, `GET /api/status`, `GET /api/trace/:variant` (SSE that sends `recent()` and then live events), `POST /api/reset`, `POST /api/terminal/send`. Unknown variant, category or mode → 404 page.
- Defaults: `internalPort` 8079 and `publicPort` 8080 inside the container. `presenterOrigin` and `origins` come from the host-port env vars in Global Constraints.

- [ ] **Step 1: Write the failing tests.** Start the apps with `app.listen(0)` and use `fetch`, with fake deps and the fixture catalog.
  - **Config:** `loadConfig({})` gives `origins.shop === "http://127.0.0.1:8081"`; `SHOP_PORT=9000` gives `"http://127.0.0.1:9000"`; `version` equals the root `package.json` version.
  - **Home:** shows all 10 names, A03 as a link to `/c/A03` with its variant count, and the other nine marked `Coming soon` with their `owaspUrl`. The footer contains `v` + the version.
  - **Variant page:**
    - `/v/sqli-auth-bypass?step=2` contains an iframe whose `src` equals `victimUrl(origins.shop, "sqli-auth-bypass", "vulnerable", entry)`, the three switch options, and the Demo commands as figures;
    - `?mode=fixed` sets the iframe to `/fixed/`;
    - `?mode=bogus` → 404;
    - `step=4` renders the `diffModes(vulnerable → fixed)` lines with `add`/`del` classes;
    - **`renders the not-running state`:** with `health` → `{ shop: false }`, step 2 has no iframe but the text "The shop isn't running" and a command figure `docker compose up -d shop`.
  - **Security:**
    - every public response sets `Content-Security-Policy` containing `default-src 'self'`, `script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'` and `frame-src` listing exactly the four `origins`;
    - every public response also sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`;
    - `POST /api/reset` and `/api/terminal/send` with `Origin: http://127.0.0.1:8081` (the shop: same site, other origin) → 403, with no `Origin` → 403, and with the presenter origin and JSON → passed to the deps.
  - **Trace:**
    - `POST /api/trace` on the **public** app → 404;
    - on the internal app, a valid event → 204 and is stored; an invalid event → 400; a body over 8 KB → 413;
    - SSE on the public app delivers an event whose `detail` is `<img src=x onerror=alert(1)>` as JSON text, never as markup;
    - `TraceStore` keeps the newest 200.
  - **Diff:** `diffModes` on a fixture dir with `vulnerable.ts`/`fixed.ts` yields the expected `add`/`del` lines.
- [ ] **Step 2: Run them.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Views are functions returning `SafeHtml` through `html`. `layout.ts` carries the banner "Intentionally vulnerable · runs in local containers only", the nav (Categories · About), the footer version, `<link>`s to `/vendor/lada-glass/2.5.0/lada-glass.css` and `/css/app.css`, and `<script type="module" src="/js/main.js">`. No inline scripts or styles.
  - Use `express.json({ limit: "8kb" })`.
  - The Origin check compares strictly to `config.presenterOrigin`.
  - `server.ts` loads config and catalog (fail fast on `ContentError`) and listens on both ports.
- [ ] **Step 4: Run them.** Run: `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the presenter server: pages, security headers, trace and health"`

### Task 5: Birch Paper look and the presenter client

Use the `frontend-design:frontend-design` skill for this task. The look is fixed by the spec and the chosen mockup (`.superpowers/brainstorm/*/content/visual-direction.html`, option B).

**Files:**
- Create: `vendor/lada-glass/2.5.0/` (a copy of `~/Desktop/code/tools/design/{lada-glass.css,VERSION,CHANGELOG.md}` and the icons used), `vendor/fonts/source-serif-4/` (variable woff2, `OFL.txt`, `README.md` with source URL, version and sha256)
- Create: `presenter/public/css/app.css`, `presenter/public/icons/a01.svg … a10.svg`, `presenter/public/img/{nordvik-logo.svg,fjord-lines.svg}`
- Create: `presenter/client/{tsconfig.json,main.ts,shortcuts.ts,deck.ts,switch.ts,copy.ts,trace-panel.ts,reset.ts}`
- Modify: `presenter/src/app.ts` (serve `/vendor`, `/css`, `/icons`, `/img`, `/js`)
- Test: `test/unit/shortcuts.test.ts`, `test/unit/icons.test.ts`

**Interfaces:**
- Consumes: Task 4 page markup. The client hooks onto `data-*` attributes:
  - `[data-deck]`, `[data-step]`;
  - `[data-switch] [data-mode]`, `iframe[data-victim][data-variant][data-entry][data-origin]`;
  - `[data-copy]`, `[data-send]`;
  - `[data-trace][data-variant]`;
  - `[data-reset]`.
  
  Task 4 views must emit exactly these.
- Produces:
  ```ts
  // client/shortcuts.ts
  export type ShortcutAction = "prev"|"next"|"mode-vulnerable"|"mode-naive"|"mode-fixed"|"reset"|"projector"|"hint"|"copy";
  export interface KeyLike { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; target: { tagName?: string; isContentEditable?: boolean } | null }
  export function shouldHandleShortcut(e: KeyLike): boolean
  export function actionFor(key: string): ShortcutAction | undefined   // ArrowLeft, ArrowRight, 1, 2, 3, r, p, h, c (case-insensitive letters)
  ```
- `client/tsconfig.json`: `lib` `["es2023","dom"]`, `module` `esnext`, `rewriteRelativeImportExtensions`, `outDir` `../public/js`, and it includes `../shared/urls.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `shouldHandleShortcut` is false for target `INPUT`, `TEXTAREA`, `SELECT`, `isContentEditable`, and with `metaKey`, `ctrlKey` or `altKey`. It's true for `ArrowRight` on `BODY`.
  - `actionFor("R") === "reset"`, `actionFor("x") === undefined`.
  - **Icons:** each of `a01 … a10` exists and has a `viewBox`, no `<script`, no `href=` starting with `http`, and `stroke="currentColor"`.
- [ ] **Step 2: Run them.** Run: `npm test`. Expected: FAIL.
- [ ] **Step 3: Build the look.**
  - The Birch Paper styles sit on Låda Glass light tokens: warm off-white, hairlines, the Source Serif 4 light headline, lingonberry (`#A83541`) and fjord-blue (`#2B5B84`) accents, and the dark terminal surface (`#1c2127`). Dark follows the system through Låda's dark tokens.
  - Under 900 px the panes stack. Touch targets are ≥ 44 px, and safe-area insets are respected. `[data-projector]` on `<html>` scales the type up.
  - The ten category icons are 24-grid line icons, stroke 1.5, round caps. Also the Nordvik logo and the fjord-lines illustration.
- [ ] **Step 4: Implement the client modules.**
  - `deck` moves between steps by URL and keyboard.
  - `switch` updates `?mode=` and the iframe `src` through `victimUrl`.
  - `copy` uses `navigator.clipboard.writeText`. If that fails, it selects the `<code>` text and sets the button label to "Press ⌘C" (Ctrl+C when `navigator.platform` isn't Mac).
  - `[data-send]` POSTs `{ text }` to `/api/terminal/send` and shows "Sent — press Enter in the terminal".
  - `trace-panel` opens an `EventSource` and appends rows using `textContent` only.
  - `reset` shows an in-page confirmation (no `confirm()`), POSTs, shows progress, and handles 409 "Already resetting".
  - `main` wires everything through `shouldHandleShortcut`/`actionFor`.
- [ ] **Step 5: Run.** Run: `npm run build:client && npm run lint && npm run typecheck && npm test`. Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "Add the Birch Paper look, category icons and the presenter client"`

### Task 6: Compose stack base, gateway and static containment test

**Files:**
- Create: `docker-compose.yml`, `gateway/nginx.conf`, `presenter/Dockerfile`, `.dockerignore`
- Test: `test/containment/compose-config.test.ts`

**Interfaces:**
- Consumes: Task 4 `server.ts` (ports 8080 public, 8079 internal).
- Produces:
  - Service names `gateway`, `presenter`, `shop`, `mysql`, `portal`, `postgres`, `intranet`, `attacker`, `resetter`. Later tasks fill in the targets' Dockerfiles; this task may stub `shop`, `portal`, `intranet`, `attacker` and `resetter` with their final security settings and a placeholder image.
  - Gateway container ports: 8080 → `presenter:8080`, 8081 → `shop:3000`, 8082 → `portal:3000`, 8083 → `intranet:8080`, 8090 → `attacker:7681` (WebSocket upgrade).
  - Host mapping: `"127.0.0.1:${PRESENTER_PORT:-8080}:8080"` and the same for the others. nginx passes `Host $http_host`.
  - Presenter env: `TRACE_ENDPOINT` for targets is `http://presenter:8079/api/trace`. Pass the `*_PORT` vars through.

- [ ] **Step 1: Write the failing test** `compose-config.test.ts`. It runs `docker compose config --format json` (execFile, no shell) and asserts:
  - every service with `ports` is `gateway`, and every port's `host_ip === "127.0.0.1"`;
  - `networks.nordvik.internal` and `networks.control.internal` are `true`, `control`'s subnet is `10.66.0.0/24`, and only `gateway` is on `edge`;
  - for `shop`, `mysql`, `portal`, `postgres`, `intranet`: `read_only: true`, `security_opt` contains `no-new-privileges:true`, `cap_drop` contains `ALL`, `cap_add` ⊆ `ALLOWED_CAP_ADD[service]` (a table in the test, empty by default; extend it only with a comment saying why), label `nordvik.resettable === "true"`, and networks exactly `["nordvik"]`;
  - only `resetter` has a volume with source `/var/run/docker.sock`, and `resetter`'s networks are exactly `["control"]`;
  - only `attacker` has `NET_RAW`/`NET_ADMIN`; attacker and resetter hold `10.66.0.10` and `10.66.0.20` on `control`;
  - `gateway` and `presenter` are `read_only: true`.
- [ ] **Step 2: Run it.** Run: `npm run test:containment`. Expected: FAIL.
- [ ] **Step 3: Write** `docker-compose.yml`, `gateway/nginx.conf` (nginx 1.27-alpine, `tmpfs` for `/var/cache/nginx`, `/var/run`, `/tmp`) and `presenter/Dockerfile`.
  - The presenter image is `node:24-slim`, runs `npm ci` for the presenter workspace, then `npm run build:client`.
  - It copies `content/`, `targets/` (for diffs), `vendor/` and the root `package.json`, and runs as the non-root `node` user.
  - Healthchecks go on every service so `docker compose up --wait` works.
- [ ] **Step 4: Run.** Run: `npm run test:containment`. Expected: PASS. Run `docker compose up -d --build --wait gateway presenter`, then `curl -s http://127.0.0.1:8080/ | grep -c "Injection"`. Expected: ≥ 1.
- [ ] **Step 5: Commit.** `git commit -m "Add the contained Compose stack, gateway and static containment test"`

### Task 7: Nordvik shop and the first variant (A03 SQLi login bypass)

**Files:**
- Create: `targets/shop/{Dockerfile,db/init.sql}`, `targets/shop/src/{server.ts,db.ts,views.ts,variants/index.ts}`, `targets/shop/src/variants/sqli-auth-bypass/{vulnerable.ts,naive.ts,fixed.ts}`
- Modify: `docker-compose.yml` (shop and mysql real images)
- Test: `test/stack/helpers.ts`, `test/stack/a03-sqli-auth-bypass.test.ts`

**Interfaces:**
- Consumes: Task 2 `createTracer`, `Mode`, `MODES`.
- Produces:
  ```ts
  // targets/shop/src/variants/index.ts
  export interface ShopDeps { db: import("mysql2/promise").Pool; trace: Tracer; variant: string; mode: Mode }
  export type ModeFactory = (deps: ShopDeps) => import("express").Router
  export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>>   // { "sqli-auth-bypass": { vulnerable, naive, fixed } }
  // test/stack/helpers.ts
  export const ORIGINS: { presenter: string; shop: string; portal: string; intranet: string; terminal: string }  // from the same env defaults
  export function postForm(url: string, fields: Record<string, string>): Promise<{ status: number; text: string }>
  export function compose(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }>   // execFile("docker", ["compose", ...args])
  export function waitHealthy(service: string, timeoutMs?: number): Promise<void>
  ```
- Shop: Express 5 on port 3000.
  - `GET /healthz` → 200 `ok`.
  - `GET /` shows the "Nordvik" shop home: Nordic products from the DB, an escaped view.
  - Each `VARIANTS` entry is mounted at `/v/<variant>/<mode>/`; a missing mode → 404.
  - Header `Content-Security-Policy: frame-ancestors ${PRESENTER_ORIGIN}`.
  - Retry the DB connection on startup for up to 60 s.
- `mysql:8.4`, `tmpfs` `/var/lib/mysql`, `/var/run/mysqld`, `/tmp`. `init.sql` seeds:
  - `users(id, username, email, password_hash CHAR(32) /* MD5 hex */, role)` with `admin` (role `admin`), `erik.lund`, `anna.berg`, `sofia.nyman`, `lars.holm` (role `customer`);
  - `products(id, name, price_sek, description)`, about 8 Nordic products.
- **Variant `sqli-auth-bypass`, entry `login`:**
  - `GET login` shows the sign-in form.
  - `POST login` (urlencoded `username`, `password`) emits a `sql` trace event containing the exact query (fixed mode: the placeholder query plus `-- params: [...]`). It responds 200 with `Signed in as <username> (<role>)` for the first returned row, or `Invalid username or password.` Output is always escaped.
  - **vulnerable:** ``SELECT id, username, role FROM users WHERE username = '${u}' AND password_hash = MD5('${p}')`` via `pool.query`.
  - **naive:** responds `Your input contains forbidden characters.` when `username` or `password` contains `--` or ` OR ` (case-sensitive). Otherwise the same query as vulnerable.
  - **fixed:** `pool.execute` with `?` placeholders.

- [ ] **Step 1: Write the failing stack tests** (against `ORIGINS.shop`).
  - vulnerable + `admin' -- -` / `x` → text contains `Signed in as admin (admin)`.
  - naive + `admin' -- -` → `forbidden characters`.
  - naive + `admin' #` → `Signed in as admin (admin)`.
  - fixed + `admin' -- -` and fixed + `admin' #` → `Invalid username or password.`
  - fixed + the real seeded password of `erik.lund` (the implementer picks it and notes it in `init.sql`) → `Signed in as erik.lund (customer)`, so the fixed mode still works.
  - After a vulnerable attempt, `GET ${ORIGINS.presenter}/api/trace/sqli-auth-bypass` (read the first SSE batch) contains a `sql` event whose `detail` includes `admin' -- -`.
  - `/v/sqli-auth-bypass/admin/login` → 404.
- [ ] **Step 2: Run them.** Run: `docker compose up -d --build --wait && npm run test:stack`. Expected: FAIL.
- [ ] **Step 3: Implement** the shop, the seed and the three modes, with the `VULNERABLE ON PURPOSE` headers and `nosemgrep` comments from Global Constraints.
- [ ] **Step 4: Run them.** Run: `docker compose up -d --build --wait shop mysql && npm run test:stack && npm run test:containment`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the Nordvik shop and the A03 SQL injection login bypass in three modes"`

### Task 8: Portal and intranet skeletons

**Files:**
- Create: `targets/portal/{Dockerfile,db/init.sql,src/server.ts}`, `targets/intranet/{Dockerfile,apache-ports.conf,www/index.php,www/healthz.php,data/employees.php}`
- Modify: `docker-compose.yml`
- Test: `test/stack/skeletons.test.ts`

**Interfaces:**
- **Portal:** Express 5 on port 3000 with `pg` and `postgres:17` (`tmpfs` data dir). The seed holds `customers` (the same people as the shop users) and `invoices` (about 12, mixed owners).
  - `GET /healthz` → `ok`.
  - `GET /` shows the "Nordvik · Customer portal" landing page with a sign-in placeholder.
- **Intranet:** `php:8.3-apache` listening on 8080 (`apache-ports.conf`). `tmpfs` `/var/run/apache2`, `/var/lock/apache2`, `/tmp`.
  - `GET /healthz.php` → `ok`.
  - `GET /` shows the "Nordvik · Intranet" employee directory from `employees.php`, escaped with `htmlspecialchars`.
- Any capabilities Apache needs (`SETUID`, `SETGID`) go in the containment test's `ALLOWED_CAP_ADD.intranet`, with a comment saying why.

- [ ] **Step 1: Write the failing stack tests:**
  - `ORIGINS.portal` `/` contains `Customer portal`;
  - `ORIGINS.intranet` `/` contains an employee name from the seed;
  - both health endpoints → `ok`;
  - presenter `GET /api/status` → `{ shop: true, portal: true, intranet: true }`.
  - `compose("stop","shop")`, then presenter `GET /v/sqli-auth-bypass?step=2` contains `The shop isn't running` and `docker compose up -d shop`; then `compose("start","shop")` and `waitHealthy("shop")`.
- [ ] **Step 2: Run them.** Run: `npm run test:stack`. Expected: FAIL.
- [ ] **Step 3: Implement** both skeletons and the compose services.
- [ ] **Step 4: Run them.** Run: `docker compose up -d --build --wait && npm run test:stack && npm run test:containment`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the Nordvik customer portal and intranet skeletons"`

### Task 9: Resetter and Reset

**Files:**
- Create: `resetter/{Dockerfile,src/docker.ts,src/reset.ts,src/server.ts}`, `presenter/src/reset.ts`
- Modify: `presenter/src/server.ts` (real `reset` dep), `docker-compose.yml`
- Test: `test/unit/resetter.test.ts`, `test/unit/presenter-reset.test.ts`, `test/stack/reset.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // resetter/src/docker.ts
  export interface DockerApi { listContainers(labels: string[]): Promise<{ id: string; service: string }[]>; restart(id: string): Promise<void> }
  export function createDockerApi(socketPath: string): DockerApi   // http over the unix socket: GET /containers/json?filters={"label":[...]}, POST /containers/{id}/restart?t=2
  // resetter/src/reset.ts
  export class NotResettableError extends Error {}
  export function createResetter(docker: DockerApi): { reset(services: string[] | "all"): Promise<{ restarted: string[] }>; busy(): boolean }
  // presenter/src/reset.ts
  export type ResetScope = { kind: "all" } | { kind: "service"; name: string } | { kind: "variant"; id: string }
  export interface ResetResult { restarted: string[] }
  export function createResetClient(resetterUrl: string, services: ServiceInfo[], catalog: CatalogEntry[], fetchImpl?: typeof fetch): (s: ResetScope) => Promise<ResetResult>
  ```
- **Resetter HTTP:** it listens only on `10.66.0.20:7000`, or `RESETTER_LISTEN`.
  - `POST /reset` `{ services: string[] }` or `{ all: true }` → 200 `{ restarted }`.
  - Any service without the label `nordvik.resettable=true` → 404.
  - Already busy → 409.
  - Every other path or method → 404.
  - It restarts databases before apps (in `resetWith` order from the request).
- **Presenter:** `variant` scope → `[...service.resetWith, service.name]` of the variant's target. One reset at a time: a second call while one is running → 409. After a reset, wait until `checkServices` reports the target healthy (up to 90 s) before resolving.

- [ ] **Step 1: Write the failing tests.**
  - **Resetter** (with a fake `DockerApi`):
    - `reset(["shop"])` lists with labels `nordvik.resettable=true` and `com.docker.compose.service=shop` and restarts that ID;
    - `reset(["gateway"])` with no labelled match → `NotResettableError`;
    - a concurrent second `reset` → `busy() === true` and a rejection with a busy error;
    - `createDockerApi` against a fake unix-socket HTTP server sends exactly the two documented requests and nothing else.
  - **Presenter reset client:**
    - variant `sqli-auth-bypass` → resetter body `{ services: ["mysql", "shop"] }`;
    - two overlapping calls → the second rejects with status 409;
    - an unknown service → rejects before any fetch.
  - **Stack:**
    - after `UPDATE users SET role='customer' WHERE username='admin'` (via `compose("exec", "-T", "mysql", ...)`), a presenter `POST /api/reset` `{ "scope": { "kind": "variant", "id": "sqli-auth-bypass" } }` with the presenter `Origin` → 200, and the vulnerable login then says `Signed in as admin (admin)` again;
    - `docker compose exec shop sh -c "touch /x"` fails (read-only).
- [ ] **Step 2: Run them.** Run: `npm test` and `npm run test:stack`. Expected: FAIL.
- [ ] **Step 3: Implement** the resetter (Node 24 slim, no dependencies, non-root user in the `docker` socket group via `group_add`) and the presenter client, and wire `POST /api/reset`.
- [ ] **Step 4: Run them.** Run: `npm test && docker compose up -d --build --wait && npm run test:stack && npm run test:containment`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the resetter and per-variant, per-service and full Reset"`

### Task 10: Attacker box, web terminal and send-to-terminal

**Files:**
- Create: `attacker/{Dockerfile,entrypoint.sh,keys.py}`, `presenter/src/terminal.ts`
- Modify: `presenter/src/server.ts` (real `sendKeys` dep), `docker-compose.yml`
- Test: `test/unit/terminal.test.ts`, `test/stack/attacker.test.ts`, `test/stack/containment-runtime.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // presenter/src/terminal.ts
  export class TerminalTextError extends Error {}
  export function validateTerminalText(text: unknown): string   // 1..4096 chars; rejects \r, \n and other C0 controls except \t
  export function createKeysClient(keysUrl: string, fetchImpl?: typeof fetch): (text: string) => Promise<void>
  ```
- **Attacker image:** `kalilinux/kali-rolling` with `ttyd`, `tmux`, `netcat-traditional`, `curl`, `sqlmap`, `python3`, `iproute2`. If the distro's `ttyd` is missing, download a pinned release binary and check its sha256. It runs as the non-root user `kali`.
- **Entrypoint:**
  - `tmux new -d -s attack`;
  - `python3 /opt/keys.py` (listens on `10.66.0.10:7001`; `POST /send` `{text}` → same validation as `validateTerminalText` → `subprocess.run(["tmux","send-keys","-t","attack","-l","--",text])`; anything else → 404);
  - `exec ttyd -p 7681 -W tmux attach -t attack`, with the Birch terminal theme through `-t`.

- [ ] **Step 1: Write the failing tests.**
  - **Unit:** `validateTerminalText("ls -la")` returns it; `""`, 4097 characters, `"a\nb"`, `"a\rb"` and `"\u001b[31m"` throw. The keys client POSTs `{ text }` JSON.
  - **Stack (attacker):**
    - a presenter `POST /api/terminal/send` `{ "text": "echo stack-test-$((6*7))" }` with the presenter `Origin` → 204;
    - then `compose("exec","-T","attacker","tmux","capture-pane","-p","-t","attack")` contains `echo stack-test-` (typed, not run);
    - `GET ${ORIGINS.terminal}/` → 200 HTML (the ttyd page);
    - from attacker, `curl -s -m 5 -X POST http://shop:3000/v/sqli-auth-bypass/vulnerable/login --data-urlencode "username=admin' -- -" -d password=x` contains `Signed in as admin`.
  - **Stack (runtime containment):**
    - from `shop`, `node -e` fetch of `http://1.1.1.1` with a 3 s timeout fails;
    - from `attacker`, `curl -m 3 http://1.1.1.1` exits non-zero;
    - from `shop`, `host.docker.internal` doesn't answer;
    - `compose("port","gateway","8080")` prints `127.0.0.1:8080`.
- [ ] **Step 2: Run them.** Run: `npm test && npm run test:stack`. Expected: FAIL.
- [ ] **Step 3: Implement** the attacker image, `keys.py`, the presenter terminal module, and the Attacker pane iframe on variant step 2 (`origins.terminal`).
- [ ] **Step 4: Run them.** Run: `npm test && docker compose up -d --build --wait && npm run test:stack && npm run test:containment`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add the attacker box with a web terminal and send-to-terminal"`

### Task 11: Browser tests and nightly stack CI

**Files:**
- Create: `playwright.config.ts`, `test/browser/variant.spec.ts`, `test/browser/home.spec.ts`, `.github/workflows/stack.yml`
- Modify: `.gitignore` (already covers `test-results/`, `playwright-report/`; confirm)

**Interfaces:**
- Consumes: everything above, against the running stack; `baseURL` is `ORIGINS.presenter`. Chromium project only.

- [ ] **Step 1: Write the failing browser tests.**
  - **Home:** ten cards, A03 live, the version in the footer; at 375 px wide, no horizontal scroll (`scrollWidth <= innerWidth`).
  - **Variant:**
    - `/v/sqli-auth-bypass`, then `ArrowRight` → step 2;
    - in the Victim frame, fill `admin' -- -` and submit → the frame shows `Signed in as admin (admin)`;
    - the trace strip shows a row containing `admin' -- -` as text, and no `img` element appears in the strip;
    - press `3` → the iframe `src` contains `/fixed/`; the same input → `Invalid username or password.`;
    - **copy:** with `clipboard-read`/`clipboard-write` granted, clicking `[data-copy]` puts the exact command in the clipboard. **Without** the permission, the button reads `Press ⌘C` or `Press Ctrl+C`, and the selection equals the command text.
    - **reset:** click Reset → the in-page confirmation → confirm → a progress state, then a done state. A second click during progress shows `Already resetting`.
- [ ] **Step 2: Run them.** Run: `npx playwright install chromium && npm run test:browser`. Expected: FAIL where the page doesn't meet them yet.
- [ ] **Step 3: Fix the page and client** until they pass, then write `stack.yml`:
  - triggered on `schedule` (nightly) and `workflow_dispatch`;
  - steps: `docker compose up -d --build --wait`, `npm run test:stack`, Playwright with `--with-deps chromium`, `npm run test:browser`, and `docker compose logs` on failure;
  - actions pinned to SHAs.
- [ ] **Step 4: Run them.** Run: `npm run test:browser`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "Add Chromium browser tests and the nightly full-stack workflow"`

### Task 12: First lesson, docs and the 0.2.0 release prep

**Files:**
- Create: `content/A03/sql-injection/auth-bypass.md`
- Modify: `README.md`, `CLAUDE.md`, `CHANGELOG.md`, `package.json` (version `0.2.0`), `SECURITY.md` (threat model), `.claude-standards`, `.github/dependabot.yml` (add `docker` ecosystem for each Dockerfile directory)

- [ ] **Step 1: Write the lesson** in the spec's developer tone. The fixture's structure is now real text.
  - Front matter: `id: sqli-auth-bypass`, `target: shop`, `entry: login`, `modes: vulnerable, naive, fixed`, `cwe: CWE-89`, `cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html`, `source: shop/src/variants/sqli-auth-bypass`.
  - Demo carries `victim` fences `admin' -- -` and `admin' #`, and an `attacker-terminal` fence with the curl from Task 10.
  - Why quotes the vulnerable line. Fix explains the placeholder query.
- [ ] **Step 2: Run everything.** Run: `npm run check && docker compose up -d --build --wait && npm run test:stack && npm run test:browser`. Expected: all PASS.
- [ ] **Step 3: Update the docs.**
  - README: real installation, every setting with its default (the port vars, profiles to come), how-tos (present a variant, reset, use send-to-terminal, play the victim), version 0.2.0 and What's new.
  - README: a screenshot grid with captions from `claude-shots --write` (home, variant Demo step, Fix diff, attacker terminal).
  - CLAUDE.md: real commands and layout.
  - CHANGELOG: move Unreleased to 0.2.0.
  - SECURITY.md: the threat model from the spec.
- [ ] **Step 4: Run the reviews.**
  - `/code-review high` on the branch, acting on findings with `superpowers:receiving-code-review`;
  - `/security-review`, since this touches containment, untrusted input and the Docker socket;
  - the `responsive-reviewer` agent at 375, 768, 1024 and 1280 px;
  - `design:accessibility-review`.
  
  Re-run Step 2 after any fixes.
- [ ] **Step 5: Commit.** `git commit -m "Version 0.2.0: foundation with the first live variant"`. Don't push. Ask the owner, naming the bump (minor: the first feature set).

---

## Later plans (not part of this plan)

There will be one plan per category, in spec order: A03 (the rest of Injection; adds `victim` and `mail`), A01, A07, A10, A02, A05, A06, A08, A04, A09, then the 1.0 polish. Each one reuses `VARIANTS`/`ModeFactory`, the content format, `createTracer`, the stack helpers and the three test tiers defined here. The PHP and Java trace helpers arrive with the first variant that needs them.
