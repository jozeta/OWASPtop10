# A01 Broken Access Control implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every variant in the spec's A01 catalogue is a live lesson. Each one is a realistic feature
of the Nordvik customer portal or intranet with Vulnerable, Naive-fix and Fixed modes, a five-step
lesson in `content/A01/`, stack tests and browser case rows. The CSRF and open-redirect lessons
follow what Chromium really does with per-port origins on 127.0.0.1.

**Architecture:**
- **Shared infrastructure comes first (Tasks 1–4):**
  - portal plumbing: seeds, grants, a CSRF token per session, account and invoice views, a 404
    page, and test helpers. The registry and its mounting loop already exist.
  - attacker pages on the collector: `/csrf/<page>/<mode>` and `/phish/portal/<mode>`, which the
    Victim pane may frame. The attacker box also gets `ffuf` and two small wordlists.
  - the presenter: the unused `attacker-web` fence becomes "Open in Victim" for an attacker page,
    and the address bar follows attacker pages.
  - the victim bot: a portal forwarder, and two new actions for Erik on the portal.
- **Variants.** Eleven go on the portal (TypeScript): `targets/portal/src/variants/<id>/{<feature>.ts,vulnerable.ts,naive.ts,fixed.ts}`.
  Two go on the intranet (PHP): `targets/intranet/src/variants/<id>/{<feature>.php,vulnerable.php,naive.php,fixed.php}`.
  The shared feature file holds the page and its safe parts, so the Fix diff is the lesson.
- **No new network, no new capability, no new published port.** The only gateway change is a
  `frame-ancestors` exception on 8091 for the attacker pages (ruling R3).

**Tech Stack:**
- Express 5 on Node 24 with Postgres 17 (the portal);
- PHP 8.3 with Apache (the intranet);
- Python 3 `http.server` (the collector);
- Playwright Chromium (the victim bot);
- `ffuf` from Kali's repository;
- `node:test` stack tests, and Playwright browser tests.

**Spec:**
- [the main design](../specs/2026-11-27-owasptop10-design.md): the A01 variant catalogue;
  Architecture (`portal`, `intranet`, `attacker` with its "CSRF page", `victim`, `mail`); Networks
  (the CSRF/`SameSite` requirement); Browser (Chromium, other browsers noted); Testing (browser
  tests for CSRF);
- [the realistic-victim amendment](../specs/2026-11-28-realistic-victim-design.md);
- model plans: [A03 XSS](2026-11-28-a03-xss.md) and [A03 command injection](2026-11-28-a03-cmdi-ssti.md).

**Variants (id → feature, `entry`, lesson, `order`).** The attacker is the customer `anna.berg`
(`midsommar-pole-7`). The victim is `erik.lund` (`lingonberry-2021`). Both are seeded demo
customers.

| # | id | target | feature | `entry` | lesson (`content/A01/…`) | order |
|---|---|---|---|---|---|---|
| 1 | `idor-invoice-id` | portal | invoice detail `invoices/<id>` + print view | `login` | `idor/numeric-id.md` | 10 |
| 2 | `idor-uuid-leak` | portal | Overview widget fed by `api/invoices`, detail `invoice/<uuid>` | `login` | `idor/leaked-uuid.md` | 20 |
| 3 | `horizontal-password` | portal | Account → Change password | `login` | `privilege-escalation/horizontal.md` | 30 |
| 4 | `vertical-admin-api` | portal | back office "Mark paid", `api/admin/invoices/<number>/paid` | `login` | `privilege-escalation/vertical.md` | 40 |
| 5 | `missing-function-check` | portal | back office Customer export, `admin/customers/export` | `login` | `function-level/hidden-admin-route.md` | 50 |
| 6 | `forced-browsing` | portal | monthly reports under `reports/` | `login` | `forced-browsing/unlinked-pages.md` | 60 |
| 7 | `mass-assignment` | portal | Account → Profile, `PATCH api/profile` | `login` | `mass-assignment/role-in-profile.md` | 70 |
| 8 | `path-traversal` | intranet | HR → Policies viewer `hr/policies?doc=` | `hr/policies` | `path-traversal/file-read.md` | 80 |
| 9 | `path-traversal-filter` | intranet | IT → Runbooks viewer `it/runbooks?page=` | `it/runbooks` | `path-traversal/filter-bypass.md` | 90 |
| 10 | `csrf-get` | portal | Account → e-invoice address (a GET action) | `login` | `csrf/get-action.md` | 100 |
| 11 | `csrf-auto-post` | portal | Account → refund account (POST) | `login` | `csrf/auto-submit.md` | 110 |
| 12 | `csrf-token-unchecked` | portal | Account → Sharing (a delegate who may see your invoices) | `login` | `csrf/unchecked-token.md` | 120 |
| 13 | `open-redirect` | portal | sign-in `?next=` | `login` | `open-redirect/phishing.md` | 130 |

The paused A03 lessons (`sqli-time-blind`, `sqli-stacked-rce`, `ssti-twig`, `cmdi-reverse-shell`) stay
paused, and their backlog items are kept.

---

## Global Constraints

**Controller rulings (fixed for this plan)**

- **R1. Same-site, not cross-site, is what the lab can show.**
  - The facts, checked against the specs:
    - The HTML spec's "obtain a site" returns *(scheme, host)* when the host has no registrable
      domain, as an IP address has none. Same-site compares scheme and host, never the port.
    - web.dev "same-site and same-origin": "Same-site: ports don't matter". Its `Sec-Fetch-Site`
      `same-site` is schemeful same-site.
    - RFC 6265 §8.5: "Cookies do not provide isolation by port."
    - MDN `Set-Cookie`: `Lax` and `Strict` cookies are always sent on same-site requests, whatever
      the method or the request type.
  - So `http://127.0.0.1:8091` (the attacker's pages) and `http://127.0.0.1:8082` (the portal) are
    the same site. The portal's `SameSite=Lax` session cookie goes with an `<img>` GET, a
    hidden-iframe POST and a `text/plain` form POST alike. `Strict` would go too. The gateway sees
    `Sec-Fetch-Site: same-site`, so its cross-site refusal does not apply.
  - The ruling:
    - Vulnerable keeps `SameSite=Lax`, as the portal always sets it.
    - **No Naive or Fixed mode uses `SameSite` as its defence**, and no test claims it stops
      anything.
    - Every defence works whatever the site is:
      - Naive: a Referer check, a JSON-only parser, a token checked only when present;
      - Fixed: a session-bound synchronizer token, plus an exact `Origin` check against
        `PORTAL_ORIGIN`.
    - The lessons teach the lab's attacker as the **same-site attacker** (on the internet: any
      sibling subdomain, e.g. a taken-over `campaign.nordvik.example`). In prose only, they say what
      Chromium does for a *cross-site* page: a `Lax` cookie is left off cross-site subresource
      requests and cross-site POSTs, but is sent on a cross-site top-level GET navigation, so the
      GET variant survives even there.
    - One sentence on Chromium's Lax-by-default: cookies without `SameSite` get `Lax`, plus a
      two-minute `POST` allowance (MDN). The portal sets `Lax` explicitly, so the allowance never
      applies.
    - One sentence notes that Firefox and Safari use the same site definition. Check MDN's
      compatibility table while writing it, and state no other browser difference unverified.
  - The cross-site case can't be demonstrated: every target port refuses
    `Sec-Fetch-Site: cross-site`, and there is only one site.
- **R2. Local Network Access doesn't interfere.** Chrome's LNA guide gates requests only when they
  step into a more private address space. A loopback page reaching loopback steps into none, so
  nothing prompts. If Playwright's Chromium ever prompts or blocks, stop and report it. Do not add
  flags.
- **R3. Attacker pages are framable by the presenter only.**
  - The 8091 server block keeps `frame-ancestors 'none'` for everything (the loot page,
    `/log.txt`, `/c`, `/k`, `k.js`).
  - One new `location ~ ^/(csrf|phish)/` block sets
    `add_header Content-Security-Policy "frame-ancestors $presenter_origin" always;` and proxies to
    the same `http://10.68.0.20:8000`.
  - This is a gateway rule change, not a containment change. It gets a static containment test,
    and the README and CLAUDE.md say so. **Owner check:** flag it in the closing report.
- **R4. No `mail` service in A01.** The phishing link and the CSRF page reach Erik the way the XSS
  keylogger link did: the victim bot, or Open in Victim. The backlog's `mail` item stays and gains
  "the A01 phishing and CSRF links".
- **R5. One placeholder trap.** `\{{` is the content escape for a literal `{{`, so a backslash before
  `{{collector}}` can't be written. The open-redirect bypass uses the percent-encoded backslash
  `/%5C{{collector}}/…` instead. Express decodes it to `/\127.0.0.1:8091/…`, and the WHATWG URL
  parser treats `\` as `/` for `http:`. Checked: `new URL("/\\127.0.0.1:8091/p", base).href` is
  `http://127.0.0.1:8091/p`, and `encodeurl` leaves `\` alone in `Location`.
- **R6. Express matches routes case-insensitively.**
  - The installed `router`'s `caseSensitive` is unset, so it is `false`: `/api/Admin/x` matches the
    route `/api/admin/x`, while `req.path` keeps the case.
  - The `vertical-admin-api` Naive depends on this. Its first stack test asserts it, so a router
    upgrade that changes the default fails loudly.
- **R7. No new published port, network or capability.** These change:
  - the victim gets `PORTAL_PORT` and a loopback forwarder to `10.68.0.12:3000`;
  - the attacker gets `PORTAL_PORT`, `PRESENTER_PORT` and the apt package `ffuf`;
  - Postgres grants widen to the columns the lessons write (Task 1).

**File layout and naming**
- Portal variants:
  - files: `targets/portal/src/variants/<id>/…`, registered in `targets/portal/src/variants/index.ts`;
  - a mode file exports `vulnerable`, `naive` or `fixed: ModeFactory`;
  - a shared file must not start with a mode name (the diff picks files by prefix);
  - client scripts for a page are string constants in the file that serves them, and a mode
    file's script lives in that mode file so the diff shows it.
- Intranet variants: `targets/intranet/src/variants/<id>/…`, registered in `src/variants.php`.
- Lessons:
  - front matter: `category: A01`, `target`, `entry`, `modes: vulnerable, naive, fixed`, `order`,
    `source: portal/src/variants/<id>` (or `intranet/…`), `cwe` and `cheatsheet` as below;
  - `vulnerability` names:
    - "Insecure direct object reference" (`idor/`, CWE-639);
    - "Privilege escalation" (horizontal CWE-639, vertical CWE-863);
    - "Missing function-level access control" (CWE-862);
    - "Forced browsing" (CWE-425);
    - "Mass assignment" (CWE-915);
    - "Path traversal" (CWE-22);
    - "Cross-site request forgery" (CWE-352);
    - "Open redirect" (CWE-601);
  - cheat sheets (all `https://cheatsheetseries.owasp.org/cheatsheets/…`):
    - `Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html` (IDOR, horizontal);
    - `Authorization_Cheat_Sheet.html` (vertical, function-level, forced browsing);
    - `Mass_Assignment_Cheat_Sheet.html`;
    - `Input_Validation_Cheat_Sheet.html` (path traversal; the Recap also links
      `https://owasp.org/www-community/attacks/Path_Traversal`);
    - `Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html`;
    - `Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html`.
- Tests:
  - stack: `test/stack/a01-<id>.test.ts`;
  - browser: one case table, `test/browser/a01-access-control.spec.ts`;
  - infrastructure: `test/stack/attacker-pages.test.ts` and `test/unit/attacker-pages.test.ts`.

**Vulnerable-on-purpose marking** (as in the A03 plans)
- The first line of every `vulnerable.*` and `naive.*` is exactly
  `// VULNERABLE ON PURPOSE: A01 <id>` (in PHP, the first line after `<?php`). The next line says
  what is wrong, and in naive what the bypass is.
- Each vulnerable line ends with `// nosemgrep: <rule-id> -- intentional demo vulnerability` when
  Semgrep reports one (check with `--disable-nosem`), else the bare form. `fixed.*` carries none.
- Every file goes in `.claude-standards` under "Intentional vulnerabilities".

**It has to feel real / fits the pane**
- An exploit lands on a real page:
  - Erik's invoice with his name and city on it;
  - "Welcome back, erik.lund" after a takeover;
  - the back office for Anna after mass assignment;
  - Erik's Account page showing the attacker's address or IBAN;
  - Anna's "Shared with you" listing Erik's invoices;
  - `/etc/passwd` or the salary list in the intranet viewer;
  - the phishing look-alike, and Erik's credentials at the collector.
- Refusals are the app's own pages, with a real status: 403 "You don't have access to this page.",
  404 "We couldn't find that invoice.", 400 with a field message.
  - **Fixed answers 404 for another customer's object, exactly as for a missing one**, so there is
    no existence oracle. Tests compare the two bodies.
- Every new page fits the Victim pane at 1280×800 and 1920×950 without scrolling. Inputs follow
  CLAUDE.md: QUIET attributes, `autocomplete="off"`, `type="text" class="masked"` for passwords.
- Portal pages keep the shared rules:
  - no inline scripts (the existing portal test checks it);
  - `/static/frame.js` and `data-presenter-origin` on every page;
  - client scripts served as files.
- `attacker-terminal` fences are one line each, reach targets as `http://portal:3000` and
  `http://intranet:8080`, keep a cookie jar at `~/portal.jar`, and parse JSON with `python3 -c`.
  `jq` is not installed.

**Trace**
- Every query a mode runs is a `sql` event (the existing `traceSql`), so the trace shows the missing
  `AND customer_id = $2`.
- Every access decision is a `note`:
  - `owner check: invoice 1 belongs to customer 2, session is customer 3 → refused` (Fixed);
  - `referer: http://127.0.0.1:8091/ → refused` (Naive csrf-get);
  - `body: {"iban":…}` (Naive csrf-auto-post);
  - `origin: http://127.0.0.1:8091 → refused` (Fixed CSRF);
  - `redirect to: <next>`;
  - `file: <resolved path>` (intranet).
- The tests read these with `readTrace`.

**Shared state**
- The lessons change portal rows: passwords, `role`, invoice `status`, `customer_settings` and
  `delegates`.
- `resetA01Portal()` in `test/stack/helpers.ts` restores the seed state in one `portalSql` call.
  Every A01 portal stack test and browser case calls it in `beforeEach`.
- Every lesson's Demo ends with "Reset the customer portal to put the data back."

**Stack vs browser tests ("No fake demos")**
- Stack tests:
  - prove the server logic over HTTP, with exactly the headers Chromium sends (asserted against a
    real Chromium run's trace note at least once per CSRF variant);
  - run the lesson's `attacker-terminal` fences in the attacker box.
- For CSRF and the open redirect, a stack test also runs the victim bot (real Chromium, top level)
  through `presenterApi("/api/victim/run", …)`.
- Browser tests prove the Victim-pane path in the presenter's Chromium for every variant and mode.
  Write each failing test first.

---

## Review Focus

1. **A CSRF test that passes for the wrong reason.** Node's `fetch` has no cookie jar, no
   `SameSite` and no Referer policy, so a stack test that sets `Origin`/`Referer` by hand proves
   only the server's check.
   - Each CSRF variant has one bot run whose trace note shows the `Referer`, `Origin` or body that
     real Chromium sent. The hand-set headers must equal it.
   - Naive's plain refusal must come from the naive check (its note), not from a missing cookie.
     The test first asserts that the bot's request carried the session (the `sql` event has Erik's
     id).
2. **Rows left over from an earlier test or mode.** A password, `role` or `status` changed by
   Vulnerable makes Fixed "succeed" or "fail" by accident.
   - `resetA01Portal()` runs in `beforeEach`, never relying on test order.
   - A Fixed test asserts the row is *unchanged* (it reads the row), not only that the response
     is a refusal.
3. **Path handling that differs between layers.** The tests pin each layer with a real request:
   - Express routes are case-insensitive, but `req.path` is not (R6);
   - `\` is `/` to the URL parser (R5);
   - Apache passes the query undecoded, `parse_str` decodes once, and naive decodes again;
   - PHP's `realpath()` returns `false` for a missing file: that is a 404 page, never a warning;
   - Apache may answer 404 itself for `%2F` in the *path*, so traversal payloads stay in the query.
4. **An IDOR test that proves too little.** Vulnerable and Naive-bypass assert the *other*
   customer's data (Erik's name, `NV-2021-0101`, his city). Fixed asserts the 404 body is
   byte-identical to the one for a missing id or UUID, and that the trace shows the owner check.
5. **Attacker pages that reach farther than intended.**
   - The collector serves only the pages in its fixed table, the mode is one of three, and no
     request value reaches a file path.
   - Framing is relaxed only under `/csrf/` and `/phish/`.
   - The presenter accepts address-bar messages from the collector only for those paths in the
     current mode, and `attacker-web` builds a URL only on the collector's origin.
   - Unit tests pin each of these.

---

### Task 1: Portal plumbing for A01: seeds, grants, CSRF token, shared views, 404, helpers

**Files:**
- Modify:
  - `targets/portal/db/init.sql`, `targets/portal/src/session.ts`, `targets/portal/src/account.ts`,
    `targets/portal/src/views.ts`, `targets/portal/src/server.ts` and
    `targets/portal/src/public/nordvik.css`;
  - `docker-compose.yml` (portal env `PORTAL_ORIGIN: http://127.0.0.1:${PORTAL_PORT:-8082}`);
  - `test/stack/helpers.ts`, `test/browser/victim-cases.ts` and `test/unit/lesson-quotes.test.ts`;
  - `.claude-standards` (an "A01" heading under the intentional vulnerabilities).
- Create:
  - `targets/portal/src/invoice.ts` (detail and print views, `loadInvoice`, `ownInvoice`);
  - `targets/portal/src/settings.ts` (the Account page, its safe queries, `checkOrigin`);
  - `test/browser/a01-access-control.spec.ts` (an empty table using `play`).
- Test: `test/stack/portal-app.test.ts`, `test/unit/portal-views.test.ts` (new) and
  `test/unit/lesson-quotes.test.ts`.

**Interfaces:**
- Seed (`init.sql`):
  - `invoices.public_id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE` and
    `invoices.due DATE NOT NULL` (issued + 30 days in the seed rows);
  - `customer_settings (customer_id INT PRIMARY KEY REFERENCES customers(id), einvoice_email VARCHAR(128) NOT NULL, refund_iban VARCHAR(34) NOT NULL)`,
    seeded for all five customers:
    - the email is the customer's own;
    - the IBANs are obviously fake: `SE00 1111 2222 3333 4444 5555` for Erik, then `…5556`, and so on;
  - `delegates (owner_id INT REFERENCES customers(id), delegate_id INT REFERENCES customers(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (owner_id, delegate_id))`,
    with no seed rows;
  - grants to `portal`:
    - `UPDATE (full_name, email, city, role, password_hash) ON customers`;
    - `UPDATE (status) ON invoices`;
    - `SELECT, INSERT, UPDATE ON customer_settings`;
    - `SELECT, INSERT, DELETE ON delegates`.
  - Seeded ids stay as they are: Erik is customer 2 with invoices 1–3, Anna is customer 3 with
    invoices 4–6, admin is 1.
- `session.ts`: `SessionUser` gains `csrf: string`. `create(user: Omit<SessionUser, "csrf">)` sets it
  to `randomBytes(32).toString("hex")`. Callers keep passing `{id, username, role}`.
- `account.ts`:
  - `PortalOptions` gains `loginNext?: (req: Request, next: string) => string`, the open-redirect
    seam. It defaults to the role's landing page and ignores `next`. The login form carries
    `<input type="hidden" name="next">` from `req.query.next`, escaped.
  - `Portal` gains `signedIn(req, res): SessionUser | undefined` (moved out of the closure) and
    `send(res, body, status = 200)`.
- `invoice.ts`:
  ```ts
  export interface InvoiceRow { id: number; public_id: string; number: string; description: string; amount_sek: number; status: string; issued: Date; due: Date; customer_id: number; full_name: string; city: string; email: string }
  export function loadInvoice(ctx: PortalDeps, by: { id: number } | { publicId: string }): Promise<InvoiceRow | undefined>   // bound SQL, no owner filter
  export function ownInvoice(ctx: PortalDeps, by: { id: number } | { publicId: string }, customerId: number): Promise<InvoiceRow | undefined> // `AND customer_id = $2`, plus the owner-check note
  export function invoicePage(nav: PortalNav, inv: InvoiceRow, links: { print?: string }): string
  export function printPage(inv: InvoiceRow): string   // "Invoice NV-…", "Billed to <full_name>, <city>", amount, due; frame.js; no header nav
  export function invoiceNotFound(nav: PortalNav): string // 404 body, the same for missing and not-yours
  ```
  - Invoice numbers in `invoicesPage` become links to `invoices/<id>` when the
    `invoicesPage(..., { linkTo?: (i) => string })` option is given (only lessons pass it; the plain
    `/app` is unchanged).
- `settings.ts`:
  ```ts
  export interface Settings { einvoiceEmail: string; refundIban: string; delegates: string[] /* usernames */; sharedWithMe: Array<{ owner: string; fullName: string; invoices: number }> }
  export function loadSettings(ctx: PortalDeps, customerId: number): Promise<Settings>
  export function accountPage(nav: PortalNav, s: Settings, parts: { einvoice?: Safe; refund?: Safe; sharing?: Safe; message?: string; status?: number }): string
  export const PORTAL_ORIGIN: string // process.env.PORTAL_ORIGIN ?? "http://127.0.0.1:8082"
  export function checkOrigin(req: Request, ctx: PortalDeps): boolean // exact match, a note either way; a missing Origin is refused
  export const IBAN = /^SE\d{2}( ?\d{4}){5}$/
  ```
  - The page shows three short sections ("E-invoices go to …", "Refunds go to …", "People who can
    see your invoices: …"). Each mode supplies its own form as `Safe` markup.
  - It fits the pane: one line per section, plus that section's one-row form.
- `server.ts`: after the variant mounts, a 404 handler renders `notFoundPage(nav)` in the portal
  layout, with frame.js. Its nav base is the `/v/<id>/<mode>` prefix of the path when it has one.
- `helpers.ts`:
  - `resetA01Portal(): Promise<void>`: one `portalSql` call that:
    - restores the five seed password hashes with `crypt('<seed>', gen_salt('bf', 8))`;
    - restores the roles (`admin` for id 1, else `customer`), the profile columns and the seed
      invoice statuses;
    - re-inserts `customer_settings`;
    - empties `delegates`.
    The seed values come from one constant that Task 1's test compares against `init.sql`.
  - `portalSignIn(base: string, user: string, secret: string): Promise<string>`: the cookie pair,
    asserting a 303.
  - `portalBase(id, mode)`.
- `victim-cases.ts`:
  - `Step` gains `plain?: true`: a non-HTML response, so there is no address report and no fit
    check, and `shows` reads `body`;
  - `Step` gains `openAttacker?: number` (Task 3 implements it; here it is only the type).
- `lesson-quotes.test.ts`: `lessons(category, dir)` covers `A01/{idor,privilege-escalation,function-level,forced-browsing,mass-assignment,path-traversal,csrf,open-redirect}`
  as well as A03.

- [ ] **Step 1: Failing tests.**
  - `portal-app`:
    - "the seed has public ids, due dates, settings for every customer and no delegates";
    - "the portal role may write only the columns the lessons write":
      `UPDATE customers SET username = 'x'` as `portal` fails with `permission denied`;
      `UPDATE customers SET role = role` succeeds;
    - "an unknown portal page is a 404 in the portal's layout with frame.js" (`/v/nope/vulnerable/x`
      and `/app/nope`);
    - "resetA01Portal restores a changed password, role, status and setting".
  - `portal-views` (unit):
    - `printPage` escapes `full_name` (`<b>` → `&lt;b&gt;`);
    - `invoiceNotFound` is the same string for any nav with the same base;
    - `accountPage` with no parts shows the three sections and no form;
    - the login page carries a hidden `next` with the escaped value.
  - `lesson-quotes`: a fixture A01 lesson directory is read.
- [ ] **Step 2:** `docker compose up -d --build --wait portal postgres && node --test test/stack/portal-app.test.ts && npm test`
  → FAIL.
- [ ] **Step 3: Implement.** The existing portal tests must still pass unchanged. The plain `/app`
  ignores `next`.
- [ ] **Step 4:** the same commands → PASS; `npm run check` → PASS.
- [ ] **Step 5: Commit** "Portal plumbing for the A01 lessons: invoice and account pages, session
  CSRF tokens, seed and grants".

### Task 2: Attacker pages on the collector, gateway framing for them, ffuf and wordlists

**Files:**
- Create:
  - `attacker/pages/{csrf-einvoice.html,csrf-einvoice-quiet.html,csrf-refund.html,csrf-refund-json.html,csrf-sharing.html,csrf-sharing-notoken.html,phish-portal.html,autosubmit.js,frame.js}`;
  - `attacker/wordlists/{common-paths.txt,months-2021.txt}`;
  - `test/stack/attacker-pages.test.ts` and `test/unit/attacker-pages.test.ts`.
- Modify:
  - `attacker/collector.py` and `attacker/Dockerfile`:
    - `ffuf` joins the apt list;
    - `COPY pages /opt/pages` and `COPY wordlists /opt/wordlists`, both read-only at `0444`, with
      their directories at `0555`;
  - `docker-compose.yml` (attacker env `PORTAL_PORT: ${PORTAL_PORT:-8082}` and
    `PRESENTER_PORT: ${PRESENTER_PORT:-8080}`);
  - `gateway/nginx.conf` (the 8091 location, R3) and `test/containment/compose-config.test.ts`.

**Interfaces (collector.py):**
- `PAGES = {("csrf","einvoice"): ("csrf-einvoice.html","csrf-get"), ("csrf","einvoice-quiet"): (…,"csrf-get"), ("csrf","refund"): (…,"csrf-auto-post"), ("csrf","refund-json"): (…,"csrf-auto-post"), ("csrf","sharing"): (…,"csrf-token-unchecked"), ("csrf","sharing-notoken"): (…,"csrf-token-unchecked"), ("phish","portal"): ("phish-portal.html","open-redirect")}`.
  - The files load once at start from `/opt/pages`.
- `GET /<kind>/<page>/<mode>`, where `mode ∈ {vulnerable, naive, fixed}` and the pair is in
  `PAGES` (otherwise 404):
  - The page is served with these substitutions:
    - `{{portal}}` → `http://127.0.0.1:<PORTAL_PORT>/v/<variant>/<mode>`;
    - `{{presenter}}` → `http://127.0.0.1:<PRESENTER_PORT>`;
    - `{{mode}}` → the mode.
  - It is logged like any request.
  - Headers: `text/html; charset=utf-8`, and
    `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' http://127.0.0.1:<PORTAL_PORT>; img-src 'self' http://127.0.0.1:<PORTAL_PORT>; form-action 'self' http://127.0.0.1:<PORTAL_PORT>; frame-src 'self' http://127.0.0.1:<PORTAL_PORT>`.
- `POST /phish/portal/<mode>`: logs the body (the existing `record`), then
  `303 Location: http://127.0.0.1:<PORTAL_PORT>/v/open-redirect/<mode>/invoices`.
- `GET /pages/autosubmit.js` and `GET /pages/frame.js` are served as `text/javascript`.
  `autosubmit.js` submits every `form[data-autosubmit]` on `DOMContentLoaded`.
- Page content (each `<html data-presenter-origin="{{presenter}}">` loads `/pages/frame.js`):
  - every `csrf-*` page is a decoy: "Nordvik Outlet: winter sale, up to 60 % off" with three
    product lines and no real links. After its request, it shows "Thanks for visiting!";
  - `csrf-einvoice`:
    `<img src="{{portal}}/account/einvoice?email=billing@nordvik-outlet.example" width="1" height="1" alt="">`;
  - `csrf-einvoice-quiet`: the same tag, plus `referrerpolicy="no-referrer"`;
  - `csrf-refund`:
    `<iframe name="sink" hidden></iframe><form data-autosubmit method="post" action="{{portal}}/account/refund" target="sink"><input type="hidden" name="iban" value="SE00 9999 8888 7777 6666 5555"></form>`;
  - `csrf-refund-json`: the same form with `enctype="text/plain"` and one input,
    `name='{"iban":"SE00 9999 8888 7777 6666 5555","pad":"'` with `value='"}'`. Chromium sends the
    body `{"iban":"SE00 9999 8888 7777 6666 5555","pad":"="}` plus CRLF. Task 12 asserts this
    through the trace;
  - `csrf-sharing`: a form to `{{portal}}/account/sharing` with `username=anna.berg` and
    `csrf=3c1f…` (one fixed 64-hex value: "Anna's own token, copied from her page");
  - `csrf-sharing-notoken`: the same form without `csrf`;
  - `phish-portal`: a look-alike of the portal's sign-in page:
    - it links the real `http://127.0.0.1:<PORTAL_PORT>/static/nordvik.css` (hotlinked, as phishing
      kits do);
    - it says "Your session timed out for security reasons. Please sign in again.";
    - its fields are `customer` and `secret` (masked) with the QUIET attributes;
    - it posts to itself.
- `frame.js` is byte-identical to `targets/shop/src/public/frame.js` (a unit test checks it).
- nginx, inside `server { listen 8091; … }`:
  ```nginx
  location ~ ^/(csrf|phish)/ {
    add_header Content-Security-Policy "frame-ancestors $presenter_origin" always;
    proxy_pass http://10.68.0.20:8000;
  }
  ```
- Wordlists:
  - `common-paths.txt`: about 60 real-looking entries (`admin`, `api`, `backup`, `docs`, `export`,
    `files`, `internal`, `logs`, `old`, `reports`, `test`, `tmp`, `uploads`, …);
  - `months-2021.txt`: `2021-01` … `2021-12`.

- [ ] **Step 1: Failing tests.**
  - `attacker-pages` (unit): `attacker/pages/frame.js` equals the shop's `frame.js`; every
    `csrf-*`/`phish-*` page contains `{{portal}}` and no inline `<script>` without `src`.
  - Static containment:
    - the 8091 server block still has `frame-ancestors 'none'` at server level;
    - exactly one `location ~ ^/(csrf|phish)/` block, with `frame-ancestors $presenter_origin` and
      `proxy_pass http://10.68.0.20:8000`;
    - every `proxy_pass` in 8091 points at the attacker's `nordvik` address.
  - `attacker-pages.test.ts`:
    - "an attacker page is served for a known page and mode, with the portal's mode base"
      (`/csrf/refund/naive` contains `http://127.0.0.1:8082/v/csrf-auto-post/naive/account/refund`);
    - "unknown pages, modes and traversal attempts are 404": `/csrf/nope/vulnerable`,
      `/csrf/refund/admin`, `/csrf/..%2f..%2fetc%2fpasswd/vulnerable`;
    - "attacker pages may be framed by the presenter, the loot page by nobody";
    - "a phishing post is logged and sent back to the real portal" (303, `Location`, and the
      collector log line `POST /phish/portal/vulnerable customer=erik.lund&secret=x`);
    - "ffuf and the wordlists are on the attacker box"
      (`inAttacker(["ffuf -V && wc -l /opt/wordlists/months-2021.txt"])` → `12`).
- [ ] **Step 2:** `npm run test:containment && npm test` → FAIL; then
  `docker compose up -d --build --wait attacker gateway && node --test test/stack/attacker-pages.test.ts`
  → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** the same commands, plus
  `node --test test/stack/collector.test.ts test/stack/gateway.test.ts test/stack/containment-runtime.test.ts`
  → PASS.
- [ ] **Step 5: Commit** "Attacker pages on the collector: CSRF decoys and a phishing look-alike,
  framable by the presenter only".

### Task 3: Presenter: `attacker-web` opens an attacker page in the Victim pane

**Files:**
- Create: `presenter/client/attacker-page.ts`.
- Modify:
  - `presenter/src/content/parse.ts` and `presenter/src/content/render.ts`;
  - `presenter/src/views/variant.ts` (iframe `data-attacker-origin="<config.origins.collector>"`);
  - `presenter/client/victim-address.ts`, `presenter/client/main.ts` and `presenter/client/copy.ts`
    (Copy on an `attacker-web` copies the absolute URL);
  - `test/browser/victim-cases.ts` (`openAttacker`).
- Test: `test/unit/content-parse.test.ts`, `test/unit/content-render.test.ts`,
  `test/unit/victim-address.test.ts`, `test/unit/attacker-page.test.ts` (new) and
  `test/browser/variant.spec.ts`.

**Interfaces:**
- The text of an `attacker-web` fence matches `^(csrf|phish)\/[a-z0-9-]{1,40}$`. Anything else is a
  `ContentError`: `attacker-web must be "csrf/<page>" or "phish/<page>"`.
- `render.ts`: an `attacker-web` figure gets Copy plus
  `<button type="button" data-open-attacker>Open in Victim</button>`, with the accessible name
  "Open the attacker's page <text> in the Victim pane".
- `attacker-page.ts`:
  - `attackerPageUrl(text: string, attackerOrigin: string, mode: string): string | null`. It returns
    `${attackerOrigin}/${text}/${mode}` only when the text passes the fence pattern and the result's
    origin is `attackerOrigin`.
  - The click handler sets `iframe.src`, focuses `#victim-title` and announces, as
    `victim-link.ts` does.
- `victim-address.ts`: `acceptLocation` also takes a message whose `event.origin` is the frame's
  `data-attacker-origin` and whose href matches
  `^<attackerOrigin>/(csrf|phish)/[a-z0-9-]{1,40}/<currentMode>(?:[?#].*)?$`. Everything else keeps
  today's rules.
- `victim-cases.ts`: `openAttacker: n` clicks the n-th `[data-open-attacker]`. It then waits for the
  address bar to show `${ORIGINS.collector}/<text>/<mode>`.

- [ ] **Step 1: Failing tests.**
  - The parser refuses `csrf/../x`, `http://evil/csrf/x` and `csrf/Refund`.
  - Render: the escaped text and the button.
  - `attacker-page`:
    - `attackerPageUrl("csrf/refund", "http://127.0.0.1:8091", "naive")` →
      `http://127.0.0.1:8091/csrf/refund/naive`;
    - `"csrf/refund?x=//evil"` → `null`.
  - `victim-address`:
    - a collector message for `/csrf/refund/naive` while the mode is naive → accepted;
    - the same in vulnerable mode → refused;
    - a collector message for `/` (the loot page) → refused;
    - the target's rules are unchanged.
  - `variant.spec.ts`, with a fixture lesson using `attacker-web csrf/einvoice`: the frame loads the
    page, and the address bar shows its URL.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement.** No `innerHTML`; text only.
- [ ] **Step 4:** `npm run build:client && npm run check` → PASS;
  `npm run test:browser -- variant.spec.ts` → PASS.
- [ ] **Step 5: Commit** "Lessons can open the attacker's page in the Victim pane".

### Task 4: The victim bot on the portal: a forwarder and two actions for Erik

**Files:**
- Modify:
  - `packages/trace/src/victim.ts`, `victim/src/actions.ts` and `victim/src/server.ts`;
  - `docker-compose.yml` (victim env `PORTAL_PORT`, `depends_on.portal: service_healthy`);
  - `test/stack/containment-runtime.test.ts`.
- Test: `test/unit/victim-contract.test.ts`, `test/unit/victim-actions.test.ts` and
  `test/stack/victim.test.ts`.

**Interfaces:**
- Every `VICTIM_ACTIONS` entry gains `target: "shop" | "portal"`. The existing two are `"shop"`.
  The new ones:
  ```ts
  "erik-opens-attacker-page": { who: "erik.lund", target: "portal", label: "Erik, signed in to the portal, opens the attacker's page", path: /^csrf\/[a-z0-9-]{1,40}$/ },
  "erik-follows-portal-link": { who: "erik.lund", target: "portal", label: "Erik opens the link, signs in, and carries on", path: /^login\?next=[^\s#&+]{1,500}$/ },
  ```
- `actions.ts`:
  - `Ports` gains `portal`. `modeBase(port, variant, mode)` takes the target's port.
  - `LANDING` becomes per target: `shop: { admin: "admin", "erik.lund": "account" }` and
    `portal: { "erik.lund": "invoices" }`.
  - `erik-opens-attacker-page <path>`:
    1. Erik signs in on `<portal base>login` (with `fill`), and the landing is checked;
    2. go to `http://127.0.0.1:<collector>/<path>/<mode>`, then wait for network idle (capped) and
       `SETTLE_MS`;
    3. log `opened the attacker's page → <status>`;
    4. go to `<portal base>account`, and log `account → <status>`.
  - `erik-follows-portal-link <path>`:
    1. go to `new URL(path, base)`; it must stay on the base's `login` (the `linkUrl` rule);
    2. sign in typed, and log `signed in → <final URL>`;
    3. if the page Erik lands on is not on the portal origin and shows `[name=customer]` and
       `[name=secret]` (the look-alike), he signs in there again, once, and logs
       `signed in again → <final URL>`;
    4. a landing on the portal's `login` with an error fails the run.
- `server.ts`: a third forwarder, `127.0.0.1:${PORTAL_PORT}` → `10.68.0.12:3000`.

- [ ] **Step 1: Failing tests.**
  - Contract:
    - `"erik-opens-attacker-page csrf/refund"` parses;
    - `"erik-opens-attacker-page phish/portal"`, `"…csrf/../x"` and
      `"erik-follows-portal-link login?next=a&b=c"` throw.
  - `victim-actions`: the portal mode base, and the look-alike detection runs only off the portal
    origin.
  - `victim.test.ts`:
    - "Erik signs in to the portal and opens an attacker page" (`variant: "csrf-get"`, `mode: "fixed"`
      once Task 14 exists; until then a fixture run against `/csrf/einvoice/fixed` asserting the log
      lines `signed in → /v/csrf-get/fixed/invoices` and `opened the attacker's page → 200`).
    - The variant isn't registered yet, so the sign-in lands on the portal's 404. Make this test
      `todo` until Task 14 and flip it there. Write it now.
  - `containment-runtime`: from the victim, `http://10.68.0.12:3000/healthz` → `ok`; the existing
    denials still hold.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npm run check` → PASS;
  `docker compose up -d --build --wait victim && node --test test/stack/victim.test.ts test/stack/containment-runtime.test.ts`
  → PASS (the new test still `todo`).
- [ ] **Step 5: Commit** "The victim bot signs in to the portal and visits attacker pages".

---

### Task 5: `idor-invoice-id`: numeric invoice ids (portal)

**Story.** "My invoices" links each invoice to `invoices/<id>`. The page loads the invoice by id and
never asks whose it is. The naive fix adds the owner check to the page, but not to the "Print"
view, which loads by id the same way.

**Files:**
- Create:
  - `targets/portal/src/variants/idor-invoice-id/{invoices.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/idor/numeric-id.md`;
  - `test/stack/a01-idor-invoice-id.test.ts`.
- Modify: `variants/index.ts`, `test/browser/a01-access-control.spec.ts` and `.claude-standards`.

**Interfaces:**
- `invoices.ts`:
  - `type Load = (deps: PortalDeps, id: number, user: SessionUser) => Promise<InvoiceRow | undefined>`;
  - `invoiceRouter(deps, load: { page: Load; print: Load })` uses `createPortal` (with the invoice
    links) and adds:
    - `GET invoices/:id(\\d{1,6})` → `invoicePage` with a Print link, or `invoiceNotFound` (404);
    - `GET invoices/:id/print` → `printPage`, or 404.
- vulnerable: both `(d, id) => loadInvoice(d, { id })`.
- naive: `page: (d, id, u) => ownInvoice(d, { id }, u.id)`, `print: (d, id) => loadInvoice(d, { id })`.
- fixed: both `ownInvoice`.

**Payloads (signed in as Anna):**

| mode | request | page |
|---|---|---|
| any | `invoices/4` | Anna's `NV-2021-0102`, "Billed to Anna Berg, Malmo" |
| vuln | `invoices/1` | Erik's `NV-2021-0101`, "Billed to Erik Lund, Uppsala" |
| naive | `invoices/1` | 404 "We couldn't find that invoice." |
| naive | `invoices/1/print` | Erik's invoice, print view |
| fixed | both | 404, the same body as `invoices/999` |

**Demo fences:**
1. `victim`: `anna.berg`, then `victim`: `midsommar-pole-7` (sign in);
2. `victim-link`: `invoices/4`, then `victim-link`: `invoices/1`;
3. `attacker-terminal`:
   `curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/idor-invoice-id/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7`;
4. `attacker-terminal`:
   `for i in 1 2 3 4 5 6 7 8 9 10 11 12; do curl -s -b ~/portal.jar http://portal:3000/v/idor-invoice-id/vulnerable/invoices/$i | grep -o 'Billed to [^<]*'; done`
   (every customer's name and city);
5. naive: `victim-link` `invoices/1/print`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: Anna opens Erik's invoice by changing the id";
  - "naive: the invoice page checks the owner, the print view doesn't";
  - "fixed: another customer's invoice is a 404 identical to a missing one, on both routes";
  - "fixed: the trace shows the owner check";
  - "the lesson's loop prints all five customers' names".
- [ ] **Step 2:** `docker compose up -d --build --wait portal && node --test test/stack/a01-idor-invoice-id.test.ts`
  → FAIL (404).
- [ ] **Step 3: Implement** the modes and the lesson.
  - Why quotes the `loadInvoice(d, { id })` line and the SQL without `customer_id`.
  - Fix centres on one loader that takes the session's customer, used by every route. Ids being
    guessable is not the bug.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in, `goto invoices/1` → `main` `/Erik Lund/`;
  - naive: `invoices/1` → `/couldn't find/`, then `invoices/1/print` → `/Erik Lund/`;
  - fixed: both → `/couldn't find/`;
  - every page fits.
- [ ] **Step 5: Commit** "A01 IDOR on the portal's numeric invoice ids".

### Task 6: `idor-uuid-leak`: unguessable ids leaked by an API listing (portal)

**Story.** After the last IDOR report, invoice pages moved to `invoice/<uuid>`: "nobody can guess
those". The Overview's "Open invoices" widget fetches `api/invoices?status=open` and keeps the
signed-in customer's rows *in the browser*. The API returns every customer's open invoices, UUIDs
included. The naive fix filters on the server, by a `customer` parameter the widget sends.

**Files:**
- Create:
  - `targets/portal/src/variants/idor-uuid-leak/{overview.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/idor/leaked-uuid.md`;
  - `test/stack/a01-idor-uuid-leak.test.ts`.

**Interfaces:**
- `overview.ts`:
  - `type ListOpen = (deps, req, user) => Promise<Array<{ public_id; number; customer_id; amount_sek; due }>>`;
  - `type Detail = (deps, publicId, user) => Promise<InvoiceRow | undefined>`;
  - `overviewRouter(deps, { list, detail, script })` adds:
    - `GET overview` (`<main data-customer="<id>">`, the widget's empty `<ul class="open-invoices">`,
      `<script src="overview.js" defer>`);
    - `GET overview.js` (the mode's script);
    - `GET api/invoices` (JSON);
    - `GET invoice/:uuid` (a UUID regex, else 404).
  - A sign-in lands on `overview` (via `loginNext`).
- vulnerable:
  - `list`: all open invoices;
  - script: `rows.filter((r) => r.customer_id === me)`;
  - `detail`: `loadInvoice({ publicId })`.
- naive:
  - `list`: `WHERE customer_id = $1` with `Number(req.query.customer) || user.id`;
  - script: fetches `api/invoices?status=open&customer=${me}`;
  - `detail`: `loadInvoice`.
- fixed:
  - `list`: by `user.id`, ignoring any query;
  - script: no parameter;
  - `detail`: `ownInvoice`.

**Payloads (as Anna):**

| mode | request | result |
|---|---|---|
| vuln | `api/invoices?status=open` | rows with `customer_id` 2, 3, 4, 5, and Erik's `public_id` |
| vuln | `invoice/<Erik's uuid>` | Erik's `NV-2021-0187` |
| naive | `api/invoices?status=open` | Anna's rows only |
| naive | `api/invoices?status=open&customer=2` | Erik's rows with his UUID, then his invoice |
| fixed | both, then the UUID taken from the DB | own rows only; 404 for Erik's UUID |

**Demo fences:**
1. sign in, as in Task 5;
2. `attacker-terminal`: the jar sign-in;
3. `attacker-terminal`:
   `curl -s -b ~/portal.jar 'http://portal:3000/v/idor-uuid-leak/vulnerable/api/invoices?status=open' | python3 -m json.tool | head -n 20`;
4. `attacker-terminal`:
   `uuid=$(curl -s -b ~/portal.jar 'http://portal:3000/v/idor-uuid-leak/vulnerable/api/invoices?status=open' | python3 -c 'import json,sys; print(next(r["public_id"] for r in json.load(sys.stdin) if r["customer_id"] == 2))'); echo "$uuid"`;
5. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/idor-uuid-leak/vulnerable/invoice/$uuid | grep -o 'Billed to [^<]*'`;
6. naive: the same with `&customer=2`.

- [ ] **Step 1: Failing stack tests:**
  - "vulnerable: the listing returns every customer's open invoices, and a leaked UUID opens Erik's";
  - "naive: the server filters by the customer parameter, which the client controls";
  - "fixed: the listing ignores the parameter, and Erik's UUID is a 404 like a random one";
  - "the widget script filters client-side only in vulnerable" (`overview.js` contains `.filter(`
    only there);
  - "the lesson's commands print Erik's name".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes the client-side `filter` and the unfiltered `SELECT`, and in naive the
    `req.query.customer` line.
  - Fix: authorise on the server, with the session's identity, on the listing and the detail
    alike. An unguessable id is not access control.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in → the `overview` widget shows Anna's 1 open invoice, then `goto` the leaked
    UUID's page (the test reads the UUID with `portalSql`) → `/Erik Lund/`;
  - naive: `goto api/invoices?status=open&customer=2` with `plain` → `body` `/"customer_id":2/`;
  - fixed: the UUID page → `/couldn't find/`.
- [ ] **Step 5: Commit** "A01 IDOR through UUIDs leaked by the portal's invoice API".

### Task 7: `horizontal-password`: change another customer's password (portal)

**Story.** Account → Change password posts the new password together with a hidden `customer`
field, the username, "so the same handler serves the back office". The server changes the password
of whoever the field names. The naive fix asks for the current password, but checks it for the
*signed-in* customer, while it still updates the customer the field names.

**Files:**
- Create:
  - `targets/portal/src/variants/horizontal-password/{password.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/privilege-escalation/horizontal.md`;
  - `test/stack/a01-horizontal-password.test.ts`.

**Interfaces:**
- `password.ts`:
  - `type Change = (deps, req, user: SessionUser) => Promise<{ ok: true; target: number } | { ok: false; message: string }>`;
  - `passwordRouter(deps, change)` adds `GET account/password` and `POST account/password`. The form
    has hidden `customer` (the signed-in username), `current`, `secret` (new), masked and QUIET.
  - Success: `sessions.destroyUser(target)`, then "Your password has been changed."
- vulnerable: `UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE username = $1`
  with `[form.customer, form.secret]`. No current-password check.
- naive:
  - `current` is required ("Enter your current password.");
  - it is checked with `LOGIN_SQL` against `user.username`;
  - then the same `UPDATE … WHERE username = $1` with `form.customer`.
- fixed:
  - `form.customer` is ignored, and `current` is checked for `user.username`;
  - `UPDATE … WHERE id = $1` with `user.id`.

**Payloads (as Anna, via curl):**

| mode | fields | then |
|---|---|---|
| vuln | `customer=erik.lund&secret=taken-over-1` | Erik signs in with `taken-over-1` → "Welcome back, erik.lund" |
| naive | the same | "Enter your current password." (400) |
| naive | `+ current=midsommar-pole-7` (Anna's own) | Erik's password changed, takeover works |
| fixed | both | Erik's hash unchanged; the second changes *Anna's* own password, as intended |

**Demo fences:**
1. the jar sign-in;
2. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/horizontal-password/vulnerable/account/password | grep -o '<input type="hidden"[^>]*>'`;
3. `attacker-terminal`:
   `curl -s -b ~/portal.jar -X POST http://portal:3000/v/horizontal-password/vulnerable/account/password -d customer=erik.lund -d secret=taken-over-1 | grep -o 'Your password has been changed\.'`;
4. `attacker-terminal`:
   `curl -s -c ~/erik.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/horizontal-password/vulnerable/login -d customer=erik.lund -d secret=taken-over-1`;
5. `attacker-terminal`:
   `curl -s -b ~/erik.jar http://portal:3000/v/horizontal-password/vulnerable/invoices | grep -o 'Welcome back, [^<]*'`;
6. naive: fence 3 with `-d current=midsommar-pole-7`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: Anna sets Erik's password through the hidden field";
  - "naive: no current password is refused";
  - "naive: Anna's own current password changes Erik's";
  - "fixed: the field is ignored; Erik's hash is unchanged, and Anna's own change works";
  - "a change signs the changed customer out" (Erik's earlier cookie → 303 login);
  - "the lesson's fences end in Welcome back, erik.lund".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes the `WHERE username = $1` line with `form.customer`, and naive's check of
    `user.username`.
  - Fix: the target of an action is the session's identity, never a request field.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in as Anna, run fence 3 via `inAttacker` after the fence 1 jar, then sign in
    in the frame as Erik with `taken-over-1` → `h1` `/Welcome back, erik.lund/`;
  - naive and fixed in the same shape;
  - the password page fits.
- [ ] **Step 5: Commit** "A01 horizontal privilege escalation through the portal's password form".

### Task 8: `vertical-admin-api`: a customer calls the admin API (portal)

**Story.** The back office's new "Open invoices" page has a **Mark paid** button that calls
`POST api/admin/invoices/<number>/paid`. The page checks the admin role; the API only checks that
someone is signed in. The portal's one client bundle, `portal.js`, is served to everyone and names
the API. The naive fix guards `/api/admin/` in a global middleware by path prefix, but Express
routes are case-insensitive (R6).

**Files:**
- Create:
  - `targets/portal/src/variants/vertical-admin-api/{office.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/privilege-escalation/vertical.md`;
  - `test/stack/a01-vertical-admin-api.test.ts`.

**Interfaces:**
- `office.ts`:
  - `officeRouter(deps, guard: { before?: RequestHandler; api: RequestHandler[] })`:
    - `GET admin/invoices`: the admin page (session role checked), open invoices with buttons,
      `<script src="portal.js" defer>`;
    - `GET portal.js`: a constant shared by all modes, with `const API = { markPaid: (n) => \`api/admin/invoices/${n}/paid\` }`
      and the click handler;
    - `POST api/admin/invoices/:number/paid`:
      `UPDATE invoices SET status = 'paid' WHERE number = $1 AND status <> 'paid' RETURNING number, status`,
      answering JSON `{number, status}`, or 404 `{error}`.
  - `guard.before` is mounted with `router.use` *before* every route; `guard.api` goes on the API
    route.
  - `requireSignedIn` and `requireAdmin` are exported. Each answers 401/403 JSON and writes a `note`.
- vulnerable: `api: [requireSignedIn]`.
- naive:
  - `before: (req, res, next) => req.path.startsWith("/api/admin/") ? requireAdmin(req, res, next) : next()`;
  - `api: [requireSignedIn]`.
- fixed: `api: [requireSignedIn, requireAdmin]`, the role read from the server session (deny by
  default). The Fix text adds that the admin API belongs on its own router with
  `router.use(requireAdmin)`.

**Payloads (as Anna, her open invoice `NV-2021-0192`):**

| mode | request | result |
|---|---|---|
| vuln | `POST api/admin/invoices/NV-2021-0192/paid` | `{"number":"NV-2021-0192","status":"paid"}`; her invoices page shows "paid" |
| naive | the same | 403 `{"error":"Admins only."}` |
| naive | `POST api/Admin/invoices/NV-2021-0192/paid` | paid |
| fixed | both | 403; the row stays `open` |

**Demo fences:**
1. the jar sign-in;
2. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/vertical-admin-api/vulnerable/portal.js | grep -o 'api/admin/[^`]*'`;
3. `attacker-terminal`:
   `curl -s -b ~/portal.jar -X POST http://portal:3000/v/vertical-admin-api/vulnerable/api/admin/invoices/NV-2021-0192/paid`;
4. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/vertical-admin-api/vulnerable/invoices | grep -o 'NV-2021-0192.*badge-[a-z]*'`;
5. naive: fence 3 with `api/Admin/…`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "Express routes ignore case but req.path keeps it" (R6, with a plain `express.Router()` in the
    test);
  - "vulnerable: a customer marks her own invoice paid";
  - "naive: the prefix guard refuses /api/admin/";
  - "naive: /api/Admin/ walks past it";
  - "fixed: both are 403 and the row stays open";
  - "the admin still marks invoices paid in every mode".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes `api: [requireSignedIn]` and naive's `startsWith`.
  - Fix: check the role at the route, deny by default. Hiding a button is not a check.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in as Anna, `inAttacker` fences 1 and 3, `goto invoices` → `/paid/` on
    `NV-2021-0192`;
  - naive: the bypass;
  - fixed: `/open/`;
  - the admin `admin/invoices` page fits.
- [ ] **Step 5: Commit** "A01 vertical privilege escalation through the portal's admin API".

### Task 9: `missing-function-check`: the hidden Customer export (portal)

**Story.** The back office has **Export customers**, `admin/customers/export`. The menu shows it to
admins only, and that is the only check. `menu.js`, served to every signed-in page, lists the menu
with `roles: ["admin"]` and filters it in the browser. The naive fix adds a secret `key` parameter,
which the menu script needs for its link, so the key is in the same public file.

**Files:**
- Create:
  - `targets/portal/src/variants/missing-function-check/{export.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/function-level/hidden-admin-route.md`;
  - `test/stack/a01-missing-function-check.test.ts`.

**Interfaces:**
- `export.ts`:
  - `exportRouter(deps, { allow: (req, user) => boolean; script: string })` adds:
    - `GET menu.js` (the mode's script);
    - `GET admin/customers/export`: an HTML "Customer export" page with a table of every customer
      (username, full name, email, city, open SEK) and "Download CSV";
    - `GET admin/customers/export.csv` (`text/csv`, `Content-Disposition: attachment`). Both
      routes use `allow`; a refusal is the 403 page.
  - Invoices pages load `menu.js`, which adds menu entries with `textContent`.
- vulnerable: `allow: (_req, user) => !!user`; the script lists
  `{ href: "admin/customers/export", label: "Export customers", roles: ["admin"] }`.
- naive: `allow: (req, user) => !!user && req.query.key === EXPORT_KEY`, where
  `EXPORT_KEY = "nv-export-2021"` (`// secret-scan:allow`). The script's link carries
  `?key=nv-export-2021`.
- fixed: `allow: (_req, user) => user?.role === "admin"`. The script leaves out admin entries for
  non-admins, a nicety; the server check is the fix.

**Payloads (as Anna):**
- vuln: `admin/customers/export` → the table with all five emails;
- naive:
  - without the key → 403;
  - `?key=nv-export-2021` (from `menu.js`) → the table;
- fixed: 403 for both. The admin gets the table.

**Demo fences:**
1. the jar sign-in;
2. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/missing-function-check/vulnerable/menu.js | grep -o 'admin/[a-z/.?=0-9-]*'`;
3. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/missing-function-check/vulnerable/admin/customers/export | grep -o '[a-z.]*@nordvik\.example'`;
4. naive: fences 2 and 3 with `?key=…`.

- [ ] **Step 1: Failing stack tests:**
  - "vulnerable: any signed-in customer opens the export";
  - "naive: without the key it is refused, and the key is in menu.js";
  - "fixed: only the admin";
  - "fixed: a customer's menu.js names no admin route";
  - "the CSV route has the same check".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes `allow: (_req, user) => !!user` and naive's key line.
  - Fix: a role check on the server for every function. Client code is public.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in as Anna, `goto admin/customers/export` → `/erik\.lund@nordvik\.example/`;
  - naive: without the key → `/don't have access/`, then with the key → the table;
  - fixed: 403 page;
  - the export page fits (5 rows).
- [ ] **Step 5: Commit** "A01 missing function-level access control on the portal's customer export".

### Task 10: `forced-browsing`: monthly reports nobody links to (portal)

**Story.** Finance exports a monthly customer report to `reports/2021-MM-customers.txt` for the
accountant. No page links to it, and it needs no sign-in at all. A wordlist finds `reports/`, and
its listing shows the files. The naive fix turns the listing off, but the file names follow the
month, so a second wordlist of months finds them.

**Files:**
- Create:
  - `targets/portal/src/variants/forced-browsing/{reports.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/forced-browsing/unlinked-pages.md`;
  - `test/stack/a01-forced-browsing.test.ts`.

**Interfaces:**
- `reports.ts`:
  - `REPORT_MONTHS = ["2021-09", "2021-10", "2021-11"]`;
  - `reportsRouter(deps, { listing: boolean; allow: (user?) => boolean })` adds:
    - `GET reports` and `GET reports/`: the HTML listing when `listing`, else the 404 page;
    - `GET reports/:month(\\d{4}-\\d{2})-customers.txt`: `text/plain`, built from the DB with bound
      SQL ("Nordvik customer report <month>", then one line per customer: username, email, city,
      open SEK). An unknown month is a 404;
    - `allow` false → the portal's 404 page (not 403: don't confirm it exists).
- vulnerable: `{ listing: true, allow: () => true }`.
- naive: `{ listing: false, allow: () => true }`.
- fixed: `{ listing: false, allow: (u) => u?.role === "admin" }`.

**Demo fences:**
1. `attacker-terminal`:
   `ffuf -s -mc 200 -w /opt/wordlists/common-paths.txt -u http://portal:3000/v/forced-browsing/vulnerable/FUZZ`
   → `reports`;
2. `attacker-terminal`:
   `curl -s http://portal:3000/v/forced-browsing/vulnerable/reports/ | grep -o '[0-9-]*-customers\.txt' | sort -u`;
3. `attacker-terminal`:
   `curl -s http://portal:3000/v/forced-browsing/vulnerable/reports/2021-11-customers.txt | head -n 7`;
4. naive: fence 1 → nothing (the listing is gone), then
   `ffuf -s -mc 200 -w /opt/wordlists/months-2021.txt -u http://portal:3000/v/forced-browsing/naive/reports/FUZZ-customers.txt`
   → `2021-09`, `2021-10`, `2021-11`.

- [ ] **Step 1: Failing stack tests:**
  - "vulnerable: ffuf finds reports and the listing names the files" (the fence via `inAttacker`);
  - "vulnerable: a report needs no sign-in and lists every customer's email";
  - "naive: reports/ is a 404, but a guessed month is served";
  - "naive: the months wordlist finds all three";
  - "fixed: a visitor and a customer get the same 404 as a missing page, the admin gets the report".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes `allow: () => true`.
  - Fix: every resource carries its own access check; being unlinked or unlisted is not a check.
    `robots.txt` gets a sentence (it advertises rather than hides).
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: `goto reports/` → the listing, then `goto reports/2021-11-customers.txt` with
    `plain` → `/erik\.lund@nordvik\.example/`;
  - naive: `reports/` → the 404 page, then the file with `plain`;
  - fixed: the 404 page.
- [ ] **Step 5: Commit** "A01 forced browsing to the portal's unlinked reports".

### Task 11: `mass-assignment`: `"role":"admin"` in a profile update (portal)

**Story.** Account → Profile saves name, email and city with `PATCH api/profile`, JSON from
`profile.js`. The handler hands the body to a small generic helper that writes every key that looks
like a column name. `role` is a column. The naive fix refuses a body with a `role` key. The helper
writes keys unquoted, and Postgres folds unquoted identifiers to lower case, so `"ROLE"` is `role`.

**Files:**
- Create:
  - `targets/portal/src/variants/mass-assignment/{profile.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/mass-assignment/role-in-profile.md`;
  - `test/stack/a01-mass-assignment.test.ts`.

**Interfaces:**
- `profile.ts`:
  - `type Save = (deps, user, body: Record<string, unknown>) => Promise<{ ok: true } | { status: number; error: string }>`;
  - `profileRouter(deps, save)` adds:
    - `GET account/profile`: the form, with `<script src="profile.js" defer>`;
    - `GET profile.js` (shared): it sends `{full_name, email, city}`;
    - `PATCH api/profile`: `express.json({ limit: "4kb" })` → `save` → `{ok:true}` or the error JSON.
  - `updateColumns(deps, id, fields)` is used by vulnerable and naive. It lives in
    `vulnerable.ts`, and naive imports it, so the Fix diff shows it:
    - every key must match `/^[A-Za-z_][A-Za-z0-9_]{0,31}$/` (otherwise 400);
    - it builds `UPDATE customers SET <key> = $n, … WHERE id = $last` with the keys unquoted;
    - a database error → 400 `{"error":"We couldn't save your profile."}` plus `traceDbError`.
- vulnerable: `updateColumns(deps, user.id, body)`.
- naive: `if (Object.hasOwn(body, "role")) return { status: 400, error: "You can't change your role." }`,
  then `updateColumns`.
- fixed: it reads exactly `full_name` (1–96), `email` (an `@` and at most 128 characters) and
  `city` (1–64), refuses anything else, and runs
  `UPDATE customers SET full_name = $1, email = $2, city = $3 WHERE id = $4`.

**Payloads:**

| mode | body | after signing in again |
|---|---|---|
| any | `{"full_name":"Anna Berg","email":"anna.berg@nordvik.example","city":"Lund"}` | city Lund |
| vuln | `{"city":"Lund","role":"admin"}` | 303 → `admin`, "Welcome back, anna.berg" |
| naive | the same | 400 "You can't change your role." |
| naive | `{"city":"Lund","ROLE":"admin"}` | the back office |
| fixed | both | 400 `unexpected field`; the role stays `customer` |

**Demo fences:**
1. the jar sign-in;
2. `attacker-terminal`:
   `curl -s -b ~/portal.jar -X PATCH http://portal:3000/v/mass-assignment/vulnerable/api/profile -H 'content-type: application/json' -d '{"city":"Lund","role":"admin"}'`;
3. the jar sign-in again, → `303 -> …/admin`;
4. `attacker-terminal`:
   `curl -s -b ~/portal.jar http://portal:3000/v/mass-assignment/vulnerable/admin | grep -o 'Welcome back, [^<]*'`;
5. naive: fence 2 with `"ROLE"`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: role in the body makes Anna an admin";
  - "naive: role is refused, ROLE is folded to role by Postgres" (read `role` with `portalSql`);
  - "fixed: unknown fields are refused and the role is unchanged";
  - "every mode saves a legitimate profile";
  - "a bad key is a 400, not a SQL error page" (`{"x; DROP":1}`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes the `Object.entries(fields)` loop, and naive's `hasOwn` line.
  - Fix: an explicit allowlist (a DTO). Denylists miss case, aliases and new columns.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in as Anna, `inAttacker` fences 1 and 2, then sign in again in the frame →
    `.greeting` `/Welcome back, anna.berg/`;
  - naive: the same with `ROLE`;
  - fixed: invoices;
  - the profile page fits.
- [ ] **Step 5: Commit** "A01 mass assignment of the role through the portal's profile API".

### Task 12: `path-traversal`: the HR policies viewer (intranet)

**Story.** HR → Policies shows a policy document chosen by `?doc=`. The viewer joins the name onto
the policies folder. The naive fix allows only `.txt` documents: `/etc/passwd` has no extension,
but HR's own restricted folder next door is full of `.txt` files.

**Files:**
- Create:
  - `targets/intranet/src/variants/path-traversal/{policies.php,vulnerable.php,naive.php,fixed.php}`;
  - `targets/intranet/data/policies/{employee-handbook.txt,travel-policy.txt,holiday-calendar-2026.txt}`;
  - `targets/intranet/data/hr-restricted/salaries-2026.txt`: fictional, the names from
    `employees.php`;
  - `content/A01/path-traversal/file-read.md`;
  - `test/stack/a01-path-traversal.test.ts`.
- Modify:
  - `targets/intranet/src/variants.php`;
  - `targets/intranet/src/layout.php` (`NORDVIK_PAGES` gains `'HR' => ['hr/policies' => 'Policies']`);
  - `test/browser/a01-access-control.spec.ts`.

**Interfaces:**
- `policies.php`:
  - `const NORDVIK_POLICIES = '/var/www/data/policies';`
  - `nordvik_policies_page(Request $req, string $docHtml, ?string $message): Response` renders the
    list of the three documents (links `hr/policies?doc=<name>`) and the open document in
    `<pre class="output">`. The text is escaped and capped at 14 lines, as the intranet does.
  - `nordvik_read_policy(callable $resolve): Closure`. A mode supplies
    `$resolve(string $doc): array{0: ?string, 1: ?string}` (the path, or the refusal message).
    The shared part reads the file: `is_file` and `is_readable`, otherwise "We couldn't find that
    document." (404). It writes the `note` `file: <path>`.
- vulnerable: `fn ($doc) => [NORDVIK_POLICIES . '/' . $doc, null]`.
- naive: `str_ends_with($doc, '.txt') ? [… same …] : [null, 'Only policy documents (.txt) can be opened.']`.
- fixed:
  - `$name = basename($doc)`;
  - the name must be in `array_diff(scandir(NORDVIK_POLICIES), ['.', '..'])`;
  - `realpath` must start with `NORDVIK_POLICIES . '/'`;
  - otherwise the 404 message.

**Payloads (`doc`):**

| mode | payload | page |
|---|---|---|
| any | `travel-policy.txt` | the travel policy |
| vuln | `../../../../etc/passwd` | `root:x:0:0:root:/root:/bin/bash` … |
| naive | the same | "Only policy documents (.txt) can be opened." |
| naive | `../hr-restricted/salaries-2026.txt` | the salary list |
| fixed | both | "We couldn't find that document." (404) |

**Demo fences:**
1. `victim-link`: `hr/policies?doc=travel-policy.txt`;
2. `victim-link`: `hr/policies?doc=../../../../etc/passwd`;
3. `attacker-terminal`:
   `curl -s 'http://intranet:8080/v/path-traversal/vulnerable/hr/policies?doc=../../../../etc/passwd' | grep -o 'root:x:[^<]*'`;
4. naive: `victim-link` `hr/policies?doc=../hr-restricted/salaries-2026.txt`.

- [ ] **Step 1: Failing stack tests:**
  - "vulnerable: ../ reads /etc/passwd";
  - "naive: a path without .txt is refused by the extension check";
  - "naive: a .txt outside the folder is read";
  - "fixed: both are 404, the trace shows no file outside the folder, the three documents open";
  - "a missing document is the 404 page, not a PHP warning" (`doc=nope.txt`, no `Warning`).
- [ ] **Step 2:** `docker compose up -d --build --wait intranet && node --test test/stack/a01-path-traversal.test.ts`
  → FAIL.
- [ ] **Step 3: Implement** and write the lesson (`php` fences; the quotes test reads them).
  - Why quotes the concatenation and naive's `str_ends_with`.
  - Fix: map a name to a known file (an allowlist). If paths must be built, resolve them with
    `realpath` and check the folder prefix with its trailing slash.
- [ ] **Step 4:** PASS. Browser cases: each payload via `openLink`, each fitting (the 14-line cap
  holds `/etc/passwd`).
- [ ] **Step 5: Commit** "A01 path traversal in the intranet's policy viewer".

### Task 13: `path-traversal-filter`: the IT runbooks viewer (intranet)

**Story.** IT → Runbooks shows a runbook by `?page=`. After a pentest, it strips `../` once. A
four-dot `....//` becomes `../` after the strip. The naive fix strips in a loop until none are left,
but the runbook links are double-encoded (`rawurlencode` of folder names), so the handler decodes
again *after* the filter, and `%252e%252e%252f` becomes `../` only then.

**Files:**
- Create:
  - `targets/intranet/src/variants/path-traversal-filter/{runbooks.php,vulnerable.php,naive.php,fixed.php}`;
  - `targets/intranet/data/runbooks/{vpn-setup.md,printer-reset.md,new-laptop.md}`;
  - `content/A01/path-traversal/filter-bypass.md`;
  - `test/stack/a01-path-traversal-filter.test.ts`.
- Modify: `variants.php`, `layout.php` (`'IT'` gains `'it/runbooks' => 'Runbooks'`) and the browser
  table.

**Interfaces:**
- `runbooks.php`: `NORDVIK_RUNBOOKS = '/var/www/data/runbooks'`, plus a page and reader like Task
  12's (`nordvik_runbooks_page`, `nordvik_read_runbook(callable $clean)`), where
  `$clean(string $page): string` returns the relative path to read. Links are written as
  `it/runbooks?page=` . `rawurlencode(rawurlencode($name))`.
- vulnerable: `fn ($p) => rawurldecode(str_replace('../', '', $p))`.
- naive: `fn ($p) => rawurldecode((function ($s) { while (str_contains($s, '../')) { $s = str_replace('../', '', $s); } return $s; })($p))`.
- fixed:
  - decode once (`rawurldecode`), then take `basename`;
  - the name must be in the folder's listing, and `realpath` must have the prefix;
  - otherwise 404.

**Payloads (`page`):**

| mode | payload | page |
|---|---|---|
| any | `vpn-setup.md` | the runbook |
| vuln | `../../../../etc/passwd` | "We couldn't find that runbook." (the filter "works") |
| vuln | `....//....//....//....//etc/passwd` | `/etc/passwd` |
| naive | `....//` × 4 | not found |
| naive | `%252e%252e%252f` × 4 + `etc/passwd` | `/etc/passwd` |
| fixed | all | not found; the runbooks open |

**Demo fences:**
1. `victim-link`: `it/runbooks?page=../../../../etc/passwd`;
2. `victim-link`: `it/runbooks?page=....//....//....//....//etc/passwd`;
3. `attacker-terminal`:
   `curl -s 'http://intranet:8080/v/path-traversal-filter/vulnerable/it/runbooks?page=....//....//....//....//etc/passwd' | grep -o 'root:x:[^<]*'`;
4. naive: `victim-link`
   `it/runbooks?page=%252e%252e%252f%252e%252e%252f%252e%252e%252f%252e%252e%252fetc/passwd`;
5. naive: `attacker-terminal`: the same with curl.

- [ ] **Step 1: Failing stack tests:**
  - "vulnerable: ../ is stripped, ....// survives it";
  - "naive: the loop removes ....//";
  - "naive: a double-encoded ../ passes the filter and is decoded after it" (the trace `file:` note
    shows `/etc/passwd`);
  - "fixed: every payload is a 404 and the runbooks open";
  - "the browser's URL parser keeps %25 as sent": `new URL(link, base).search` contains
    `%252e`, so Open in Victim sends exactly the fence.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes both filters and the late `rawurldecode`.
  - Fix: decode once, before validation. Validate the result, not the input. An allowlist beats
    any filter.
- [ ] **Step 4:** PASS. Browser cases: each row via `openLink`, each fitting.
- [ ] **Step 5: Commit** "A01 path traversal filter bypasses in the intranet's runbook viewer".

### Task 14: `csrf-get`: a GET that changes the e-invoice address (portal + attacker page + bot)

**Story.** Account → "Send my invoices to" started as the link in a confirmation email, so it is a
GET: `account/einvoice?email=…`. Any page Erik opens while signed in can make that request with an
`<img>`. The session cookie is `SameSite=Lax`, and it still goes: the attacker's page is on the
same site (R1). The naive fix refuses a foreign `Referer`, but lets a request *without* one through.
`referrerpolicy="no-referrer"` sends none.

**Files:**
- Create:
  - `targets/portal/src/variants/csrf-get/{einvoice.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/csrf/get-action.md`;
  - `test/stack/a01-csrf-get.test.ts`.
- Modify: flip Task 4's `todo` in `test/stack/victim.test.ts`.

**Interfaces:**
- `einvoice.ts`:
  - `einvoiceRouter(deps, { change: "get" | "post"; guard?: (req, deps) => string | undefined })`
    adds:
    - `GET account` (`accountPage` with the einvoice form, `method` = `change`);
    - `GET account/einvoice`:
      - with `change: "get"`: the guard runs (a returned message → 403 page), then
        `UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2` and 303 → `account`;
      - with `change: "post"`: a confirm page with a POST form and the `csrf` hidden field;
    - `POST account/einvoice` (fixed only): `checkOrigin`, and the token compared with
      `timingSafeEqual`.
  - It writes the `note`s `referer: <value|none>` and `origin: …`.
- vulnerable: `{ change: "get" }`.
- naive: `{ change: "get", guard: (req) => { const r = req.get("referer"); return r && !r.startsWith(PORTAL_ORIGIN + "/") ? "This request came from another site." : undefined; } }`.
- fixed: `{ change: "post" }`.

**Attacker pages and results** (Erik signed in; the page opened by the bot or in the Victim pane):

| mode | page | Referer Chromium sends | Erik's account shows |
|---|---|---|---|
| vuln | `csrf/einvoice` | `http://127.0.0.1:8091/` | `billing@nordvik-outlet.example` |
| naive | `csrf/einvoice` | the same | refused (note `referer: http://127.0.0.1:8091/ → refused`); still `erik.lund@…` |
| naive | `csrf/einvoice-quiet` | none | `billing@nordvik-outlet.example` |
| fixed | both | — | unchanged (the GET only shows a confirm page) |

**Demo fences:**
1. `victim`: `erik.lund`, then `victim`: `lingonberry-2021` (the presenter signs in as Erik, in
   the Victim pane);
2. `attacker-terminal`: `cat /opt/pages/csrf-einvoice.html` (the whole attack is one `<img>`);
3. `attacker-web`: `csrf/einvoice`;
4. `victim-link`: `account`;
5. `victim-bot`: `erik-opens-attacker-page csrf/einvoice` (the same, with the bot as Erik);
6. naive: `attacker-web` `csrf/einvoice`, then `attacker-web` `csrf/einvoice-quiet`, then
   `victim-link` `account`.

The What step states R1 in two sentences. The Why step quotes the `router.get("/account/einvoice"`
line and naive's `r &&`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: a GET from another port changes the address with the Lax cookie" (`getPage` with
    Erik's cookie and `Referer: http://127.0.0.1:8091/`);
  - "the bot proves it in Chromium": the run with `index: 0`, then `portalSql` reads
    `billing@nordvik-outlet.example`, and `readTrace` has `referer: http://127.0.0.1:8091/`
    (this pins R1 and the header the other tests send);
  - "naive: a foreign Referer is refused, the row is unchanged";
  - "naive: the no-referrer page changes it" (bot run → `referer: none`);
  - "fixed: GET changes nothing, a POST without the token or from another origin is refused, the
    portal's own form works".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Fix: no state change on GET. A session-bound token plus an exact `Origin` check on the POST.
    Name Fetch Metadata (`Sec-Fetch-Site: same-site` for this attacker) as a further layer.
  - Say plainly that `SameSite` doesn't help between ports, and why (R1).
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: sign in as Erik, `openAttacker: 0`, `goto account` →
    `/billing@nordvik-outlet\.example/`;
  - naive: `openAttacker: 0` → unchanged, then `openAttacker: 1` → changed;
  - fixed: unchanged;
  - the decoy page and the account page fit.
  The `victim.test.ts` `todo` now runs against `csrf-get` and passes.
- [ ] **Step 5: Commit** "A01 CSRF on the portal's e-invoice GET link".

### Task 15: `csrf-auto-post`: an auto-submitted form changes the refund account (portal)

**Story.** Account → Refund account is a POST form, so the developer thought a link couldn't
trigger it. The attacker's page submits a hidden form into a hidden frame the moment Erik opens it.
The portal's `frame-ancestors` stops the answer from *rendering* in that frame, but the request has
already been handled. The naive fix makes the endpoint "JSON only, since forms can't send JSON".
Its parser reads any body as text and `JSON.parse`s it, and a `text/plain` form can spell JSON.

**Files:**
- Create:
  - `targets/portal/src/variants/csrf-auto-post/{refund.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/csrf/auto-submit.md`;
  - `test/stack/a01-csrf-auto-post.test.ts`.

**Interfaces:**
- `refund.ts`:
  - `type ReadIban = (req, deps, user) => { iban: string } | { status: number; error: string }`;
  - `refundRouter(deps, { parsers: RequestHandler[]; read: ReadIban; script?: string })` adds:
    - `GET account` (the refund form; in naive and fixed, `refund.js` sends it with `fetch`);
    - `POST account/refund`: `parsers`, then `read`; then `IBAN` validation and
      `UPDATE customer_settings SET refund_iban = $1 WHERE customer_id = $2`. A form request is
      answered with a 303 → `account`, JSON with `{ok:true}`.
- vulnerable: `parsers: []` (the global urlencoded parser); `read` takes `req.body.iban`.
- naive:
  - `parsers: [express.text({ type: "*/*", limit: "2kb" })]`;
  - `read`: `typeof req.body === "string"`, else 400 `{"error":"Send JSON."}`, then `JSON.parse`
    (a failure is the same 400), then `.iban`;
  - it writes the note `body: <raw, 200 chars>`.
  - A urlencoded body was already parsed into an object by the global parser, so it gets the 400.
- fixed:
  - `parsers: [express.json({ limit: "2kb" })]`;
  - `read`:
    - `req.is("application/json")`, else 415;
    - `checkOrigin`, else 403;
    - the `X-CSRF-Token` header must equal the session's token (`timingSafeEqual`), else 403.
  - `refund.js` sends both, reading the token from `<main data-csrf>`.

**Attacker pages and results:**

| mode | page | request Chromium sends | refund account |
|---|---|---|---|
| vuln | `csrf/refund` | urlencoded `iban=SE00 9999 …` | `SE00 9999 8888 7777 6666 5555` |
| naive | `csrf/refund` | the same | 400 "Send JSON."; unchanged |
| naive | `csrf/refund-json` | `text/plain`, `{"iban":"SE00 9999 8888 7777 6666 5555","pad":"="}` | changed |
| fixed | both | — | 415, or 403 on the token or origin; unchanged |

**Demo fences:** sign in as Erik; `attacker-terminal` `cat /opt/pages/csrf-refund-json.html`;
`attacker-web` `csrf/refund`; `victim-link` `account`; `victim-bot`
`erik-opens-attacker-page csrf/refund`; then for naive, `attacker-web` `csrf/refund` and
`attacker-web` `csrf/refund-json`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: the auto-submitted form changes Erik's refund account" (bot run, then `portalSql`);
  - "naive: a urlencoded form is refused as not JSON" (the bot run, then the note);
  - "naive: a text/plain form spells JSON and passes": the bot run, then the trace note equals
    `body: {"iban":"SE00 9999 8888 7777 6666 5555","pad":"="}` (whitespace trimmed). This pins the
    Chromium encoding.
  - "fixed: the wrong type is 415, a missing token or a foreign origin is 403, the portal's own
    script works" (an HTTP request with the right headers);
  - "the hidden frame never shows the portal's answer, but the row changed" (in vulnerable, the bot
    log has no error and the row is changed).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes vulnerable's `req.body.iban` route without a check, and naive's
    `express.text({ type: "*/*"`.
  - Fix: a token, plus a strict `application/json` content type, which a cross-origin page can only
    send after a CORS preflight that the portal never grants. Plus the Origin check. R1 again in one
    line.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: `openAttacker: 0`, then `goto account` → `/SE00 9999 8888/`;
  - naive: page 0 → unchanged, then page 1 → changed;
  - fixed: unchanged.
- [ ] **Step 5: Commit** "A01 CSRF with an auto-submitted form on the portal's refund account".

### Task 16: `csrf-token-unchecked`: a token that is sent but not checked (portal)

**Story.** Account → Sharing lets Erik give someone (his accountant) access to his invoices. The
form even carries a `csrf` token, but the server never compares it. The attacker copies the form
from her own account, token and all, and adds herself. The naive fix compares the token **only when
the field is there**. Leave the field out, and nothing is compared.

**Files:**
- Create:
  - `targets/portal/src/variants/csrf-token-unchecked/{sharing.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/csrf/unchecked-token.md`;
  - `test/stack/a01-csrf-token-unchecked.test.ts`.

**Interfaces:**
- `sharing.ts`:
  - `type CheckToken = (req, deps, user: SessionUser) => string | undefined` (a refusal message);
  - `sharingRouter(deps, check)` adds:
    - `GET account/sharing` (the form: `username`, hidden `csrf` = the session's token);
    - `POST account/sharing`: `check`, then looks up `username` (bound), then
      `INSERT INTO delegates … ON CONFLICT DO NOTHING`, then 303 → `account/sharing`;
    - `GET shared` ("Shared with you": per owner, the full name and their latest 6 invoices, by
      bound SQL through `delegates`).
- vulnerable: `() => undefined`.
- naive: `(req, _d, u) => "csrf" in req.body && req.body.csrf !== u.csrf ? "Your session has expired. Reload the page and try again." : undefined`.
- fixed: `checkOrigin`, then the token required and compared with `timingSafeEqual`.

**Attacker pages and results:**

| mode | page | Anna's `shared` page |
|---|---|---|
| vuln | `csrf/sharing` (Anna's copied token) | "Erik Lund shares 3 invoices with you", `NV-2021-0101` … |
| naive | `csrf/sharing` | 403 "Your session has expired…"; nothing shared |
| naive | `csrf/sharing-notoken` | shared |
| fixed | both | nothing shared |

**Demo fences:** sign in as Erik; `attacker-web` `csrf/sharing`; `victim-bot`
`erik-opens-attacker-page csrf/sharing`; then `attacker-terminal`, the jar sign-in as Anna, and
`curl -s -b ~/portal.jar http://portal:3000/v/csrf-token-unchecked/vulnerable/shared | grep -o 'NV-2021-0[0-9]*'`;
then naive with `csrf/sharing-notoken`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA01Portal)`):
  - "vulnerable: a wrong token is accepted and Anna sees Erik's invoices";
  - "naive: a wrong token is refused";
  - "naive: no token field is accepted";
  - "fixed: missing, wrong or another session's token, or a foreign origin, is refused; Erik's own
    form works";
  - "the bot proves the naive bypass in Chromium" (the run, then `portalSql` counts 1 delegate row).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes `() => undefined` and naive's `"csrf" in req.body &&`.
  - Fix: required, bound to the session, constant-time compare. Also a token that is valid but
    belongs to another session must fail (the test does this with Anna's real token).
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: Erik in the pane, `openAttacker: 0`, then `inAttacker` Anna's jar and `shared` →
    `NV-2021-0101`;
  - naive: both pages;
  - fixed;
  - `account/sharing` and `shared` fit.
- [ ] **Step 5: Commit** "A01 CSRF with an unchecked token on the portal's invoice sharing".

### Task 17: `open-redirect`: sign-in `next` sends Erik to a phishing page (portal + bot)

**Story.** The portal's sign-in honours `?next=` so a link to an invoice survives the sign-in
detour. The attacker mails Erik a real portal link whose `next` is the attacker's look-alike. Erik
signs in on the real portal, lands on "Your session timed out, sign in again", types his password
again, and is sent back to his real invoices. The naive fix allows only paths starting with `/`,
and not `//`. To the URL parser, `/\host` is `//host` (R5).

**Files:**
- Create:
  - `targets/portal/src/variants/open-redirect/{redirect.ts,vulnerable.ts,naive.ts,fixed.ts}`;
  - `content/A01/open-redirect/phishing.md`;
  - `test/stack/a01-open-redirect.test.ts`.

**Interfaces:**
- `redirect.ts`: `redirectRouter(deps, next: (raw: string, base: string) => string | undefined)` =
  `createPortal(deps, { loginNext: (req, raw) => next(raw, base) ?? landing })`. It writes the note
  `redirect to: <value>`.
- vulnerable: `(raw) => raw || undefined`.
- naive: `(raw) => (raw.startsWith("/") && !raw.startsWith("//") ? raw : undefined)`.
- fixed:
  - `(raw, base) => /^[a-z][a-z0-9/-]{0,63}$/.test(raw) && new URL(raw, \`http://x${base}/\`).pathname.startsWith(\`${base}/\`) ? raw : undefined`;
  - a portal-relative path only; anything else lands on `invoices`.

**Payloads (the `victim-link` and `victim-bot` path; `{{collector}}` → `127.0.0.1:8091`):**

| mode | path | Erik ends on | collector |
|---|---|---|---|
| any | `login?next=invoices` | his invoices | — |
| vuln | `login?next=http://{{collector}}/phish/portal/vulnerable` | the look-alike, then after his second sign-in back on his invoices | `POST /phish/portal/vulnerable customer=erik.lund&secret=lingonberry-2021` |
| naive | the same | his invoices (not a path) | nothing |
| naive | `login?next=/%5C{{collector}}/phish/portal/naive` | the look-alike | the credentials |
| fixed | both | his invoices | nothing |

**Demo fences:**
1. `victim-link`: the vulnerable path (the presenter plays Erik: sign in, see the look-alike and
   its address in the bar, sign in again);
2. `victim-bot`: `erik-follows-portal-link login?next=http://{{collector}}/phish/portal/vulnerable`;
3. `attacker-terminal`: `grep 'POST /phish' ~/collector.log | tail -1`;
4. `attacker-terminal`:
   `curl -s -c ~/erik.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/open-redirect/vulnerable/login -d customer=erik.lund -d secret=lingonberry-2021`;
5. `attacker-terminal`:
   `curl -s -b ~/erik.jar http://portal:3000/v/open-redirect/vulnerable/invoices | grep -o 'Welcome back, [^<]*'`;
6. naive: the `victim-bot` with the `%5C` path, then fence 3.

- [ ] **Step 1: Failing stack tests** (`beforeEach`: `resetA01Portal()`, `clearCollector()`):
  - "vulnerable: the sign-in answers 303 to the attacker's page" (`Location: http://127.0.0.1:8091/phish/portal/vulnerable`);
  - "naive: an absolute URL is ignored, but /\\ passes the check" (`Location: /\127.0.0.1:8091/phish/portal/naive`),
    plus "/\\ resolves to the attacker's origin" (`new URL(location, portalBase).origin === ORIGINS.collector`);
  - "fixed: anything but a portal path lands on invoices";
  - "the bot is phished in Chromium": `erik-follows-portal-link` on vulnerable, then the collector
    has `POST /phish/portal/vulnerable customer=erik.lund&secret=lingonberry-2021`, and the bot log
    ends `signed in again → http://127.0.0.1:8082/v/open-redirect/vulnerable/invoices`;
  - the same for the naive bypass; nothing for fixed;
  - "the lesson's fences sign the attacker in as Erik".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes `(raw) => raw || undefined` and naive's `startsWith`.
  - Fix: allow a relative path of your own app, or map a code to a destination; never take a URL.
    Name the backslash, `//`, `%2F`, and scheme tricks.
  - The Demo points at the Victim address bar on the look-alike.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: `openLink: 0`, then sign in as Erik → `h1` `/Your session timed out/`, with the
    address bar on `127.0.0.1:8091/phish/portal/vulnerable`; sign in again → his invoices; the
    collector `matches` his credentials;
  - naive: the `%5C` link → the same;
  - fixed: invoices; collector `none: /phish/`;
  - the look-alike fits.
- [ ] **Step 5: Commit** "A01 open redirect from the portal's sign-in into a phishing page".

---

### Task 18: Docs, standards and the whole-suite run

**Files:**
- `README.md`:
  - the A01 lessons;
  - the attacker pages (`/csrf/…`, `/phish/…`, framable by the presenter only);
  - `ffuf` and the wordlists;
  - the victim bot's portal actions;
  - the settings table: `PORTAL_PORT` is now used by the victim and the attacker too;
  - the same-site note (R1) next to "present from a dedicated browser profile";
  - a screenshot grid with captions: an IDOR invoice, the decoy page, Erik's changed account, the
    phishing look-alike with its address bar, `/etc/passwd` in the policy viewer.
- `CHANGELOG.md`: under Unreleased, A01 Broken Access Control: 13 lessons.
- `CLAUDE.md`:
  - Status: A01 is live;
  - Layout: `content/A01/…`, the portal registry is no longer empty, `attacker/pages`,
    `attacker/wordlists`;
  - Network layout: 8091's `/csrf/` and `/phish/` framing exception (R3), and the victim's portal
    forwarder;
  - the `attacker-web` fence;
  - the A01 lesson-quotes directories;
  - the CSRF rule: "SameSite is never a lab defence: every 127.0.0.1 port is the same site".
- `SECURITY.md`: attacker pages are framable by the presenter, and the bot visits them; the portal
  role's widened grants are lab data only.
- `docs/backlog.md`:
  - the `mail` item gains the A01 phishing and CSRF links (R4);
  - add what the run found;
  - the owner check for R3.
- `.claude-standards`: every new vulnerable file with its Semgrep result.
- `docs/screenshots/*`.
- **No version bump:** numbering waits for the owner (four A03 lessons are paused).

- [ ] **Step 1:** `semgrep scan --config p/default --severity ERROR --error --metrics off` → no
  findings. Then with `--disable-nosem`: every reported line is a marked line, with its rule id in
  the comment.
- [ ] **Step 2:** `npm run check`; then, with no presenter tab open,
  `docker compose down && docker compose up -d --build --wait && npm run test:stack && npm run test:browser`
  → all PASS. Note the added run time.
- [ ] **Step 3:** Retake the screenshots (1280 px, light theme). Update the README grid, with a
  caption under each image.
- [ ] **Step 4:** Present each A01 lesson once end to end in Chromium (Edge or Chrome) at 1280×800
  and 1920×950: Open in Victim, the attacker page, Run, Send, copy, the switch and Reset. Confirm
  that no Local Network Access prompt appears (R2).
- [ ] **Step 5: Commit** "Document the A01 Broken Access Control lessons".
