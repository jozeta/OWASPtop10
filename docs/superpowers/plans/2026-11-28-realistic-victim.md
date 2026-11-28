# Realistic victim implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Victim pane is a bright browser window, and a successful exploit lands in a real
Nordvik back office instead of showing a status line.

**Architecture:**
- The shop gains in-memory sessions, a storefront shell and back-office and account pages, shared
  by every mode router.
- Nordvik pages report their URL to the presenter with `postMessage`; the presenter shows it in a
  light address bar.
- The targets drop dark mode.

**Tech stack:** Express 5 (shop, presenter), MySQL seed, `node:test` stack tests, Playwright.

**Spec:** [docs/superpowers/specs/2026-11-28-realistic-victim-design.md](../specs/2026-11-28-realistic-victim-design.md)
(it amends the main design).

## Global constraints

- **Containment and the presenter's security rules are unchanged.**
  - Trace and `postMessage` data are untrusted: rendered with `textContent` only.
  - Origin and source are checked.
- **Vulnerable code stays exactly as vulnerable.** Payloads `admin' -- -` (vulnerable) and
  `admin' #` (naive) keep working; Fixed refuses both.
- **The session cookie:**
  - name `nordvik_session`;
  - `HttpOnly; SameSite=Lax; Path=/v/<variant>/<mode>/`;
  - a 32-byte random hex token.
- **Redirects** use `303` with a relative `Location` (`admin` or `account`).
- **Message type** `nordvik:location`; `href` is at most 2048 characters and must start with the
  target origin + `/`.
- **The shop has no dark-mode block.** Its CSS accent differs from the lab's fjord blue, and buttons
  keep at least 4.5:1 contrast.
- **No dead links or buttons** in the victim app.

## Review focus

1. A Fixed-mode page must not show a Vulnerable-mode login (cookie path per mode).
2. `/admin` without a session, or with a customer session, redirects to `login` (or to `account`
   for a customer).
3. A forged `postMessage` from another frame or origin must not change the address bar.
4. In the reset test, the damaged admin role lands on `account`; after a reset it lands on `admin`.
5. The victim pane stays bright in dark mode (browser test on the computed background).

---

### Task 1: Shop sessions, back office and account (stack tests first)

**Files:**
- Create: `targets/shop/src/session.ts`, `targets/shop/src/account.ts`
- Modify: `targets/shop/src/variants/sqli-auth-bypass/login.ts`, `targets/shop/src/views.ts`,
  `targets/shop/db/init.sql`
- Test: `test/stack/a03-sqli-auth-bypass.test.ts`, `test/stack/reset.test.ts`,
  `test/stack/attacker.test.ts`, `test/stack/helpers.ts` (`postForm` gets `redirect: "manual"` and
  returns `location` and `cookie`)

**Interfaces:**
- `createSessions(): Sessions` with `create(user: SessionUser): string`,
  `get(token: string | undefined): SessionUser | undefined` and `destroy(token)`.
  `SessionUser = { id: number; username: string; role: string }`.
- `accountRoutes(router, deps, sessions)`: mounts `GET admin`, `GET admin/orders`,
  `GET admin/customers`, `GET account` and `POST logout`.
- `LoginResult.user` gains `id`.

- [ ] **Step 1: Write the stack tests.**
  - vulnerable `admin' -- -` → 303, `location` `admin`, a `nordvik_session` cookie with
    `Path=/v/sqli-auth-bypass/vulnerable/` and `HttpOnly`. A GET to `admin` with the cookie → 200
    containing `Welcome back, admin` and a customer email `erik.lund@nordvik.example`.
  - naive: `admin' -- -` → 200 "forbidden characters"; `admin' #` → 303 `admin`.
  - fixed: both payloads → 200 "Invalid username or password."; `erik.lund` /
    `lingonberry-2021` → 303 `account`, and the page says `Welcome back, erik.lund`.
  - `admin` without a cookie → 303 `login`. A vulnerable cookie sent to fixed `admin` → 303
    `login`. `logout` clears the session.
  - reset test: after the damage the location is `account`; after the reset it is `admin`.
  - attacker test: the two-step curl prints `303` and `Welcome back, admin`.
- [ ] **Step 2: Run them** against the stack (`docker compose up -d --build --wait shop`, then
  `node --test test/stack/a03-sqli-auth-bypass.test.ts`). Expect FAIL.
- [ ] **Step 3: Implement.**
  - The sessions, the redirects, the storefront shell (nav: Shop, Sign in or Account; a footer) and
    the back office (top bar "Welcome back, admin", Sign out, sidebar Dashboard / Orders /
    Customers, figures and tables).
  - Add the `orders` seed and more products.
  - All back-office SQL is parameterised.
- [ ] **Step 4: Run the stack tests.** Expect PASS.
- [ ] **Step 5: Commit.**

### Task 2: Nordvik look: always light, minimal, more content

**Files:** `targets/{shop,portal}/src/public/nordvik.css`, `targets/intranet/www/nordvik.css`,
`test/unit/final-wave.test.ts`

- [ ] **Step 1: Change the contrast test:**
  - no `prefers-color-scheme: dark` in any target CSS;
  - light contrast still at least 4.5:1;
  - `--accent` is not the lab's fjord blue.
  Run it. Expect FAIL.
- [ ] **Step 2: Restyle.**
  - White page, a Nordvik pine accent.
  - The shop's storefront and back-office styles: sidebar, stat tiles, tables. Clean and minimal.
- [ ] **Step 3: Run it.** Expect PASS. Then commit.

### Task 3: Address reporting from Nordvik pages

**Files:**
- Create: `targets/shop/src/public/frame.js` (static, no inline script)
- Modify: `views.ts` (load it with `<script src="/static/frame.js" defer>`)
- Modify: the portal and intranet layouts, if they have a shared layout (same file, served
  statically)

- [ ] The script posts `{type: "nordvik:location", href: location.href}` to the presenter origin.
  That origin comes from a `data-presenter-origin` attribute on `<html>`, set by the shop from
  `PRESENTER_ORIGIN`. It does nothing when not framed.
- [ ] The stack test asserts the shop page includes the script and the attribute. Then commit.

### Task 4: Presenter victim window

**Files:**
- Create: `presenter/client/victim-address.ts` and its pure helper
  `acceptLocation(msg, expectedOrigin): string | null`
- Modify: `presenter/client/main.ts`, `presenter/src/views/variant.ts` (the address bar
  `<p class="victim-address" data-victim-address>` with the initial `src`, the class `pane-victim`),
  `presenter/public/css/app.css` (fixed light tokens on `.pane-victim`, shadow)
- Modify: `presenter/client/switch.ts` (a mode switch resets the address to the new `src`)
- Test: `test/unit/victim-address.test.ts` and the browser test (dark mode: the victim pane's
  computed background is white; the address shows `…/admin` after the login)

- [ ] **Step 1: Unit tests** for `acceptLocation`: the wrong type, the wrong origin, a lookalike
  prefix (`http://127.0.0.1:80810`), too long, not a string → `null`; valid → the `href`. Run
  them. Expect FAIL.
- [ ] **Step 2: Implement.** The listener also checks `event.source === frame.contentWindow` and
  sets `textContent`.
- [ ] **Step 3: Browser tests.** Update `variant.spec.ts` / `a11y-review.spec.ts` to the new text.
  Add the dark-mode brightness assertion and the address assertion. Run them. Expect PASS. Then
  commit.

### Task 5: The lesson, the docs and the rule

**Files:** `content/A03/sql-injection/auth-bypass.md`, `CLAUDE.md`, `README.md`, `CHANGELOG.md`,
the main spec (a pointer to the amendment)

- [ ] The Demo text describes the back office. The `attacker-terminal` fence holds the two-step
  command.
- [ ] `CLAUDE.md` gets the rule: an exploit's result is a real page of the target app, never a lab
  message; the Victim pane is always light; targets have no dark mode.
- [ ] The CHANGELOG gets an Unreleased entry.
- [ ] Retake the README screenshots. Run `npm run check`, `npm run test:stack` and
  `npm run test:browser`. Commit.
