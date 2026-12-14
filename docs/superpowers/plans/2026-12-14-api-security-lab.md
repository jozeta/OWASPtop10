# OWASP API Security Top 10 lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third lab, the OWASP API Security Top 10 (2023), on the home page after the 2025 lab: ten categories that
cross-list a subset of the existing lessons by id, and two new lessons (`sms-cost-amplification` in API4,
`shadow-api-version` in API9), with every place that knew "the other lab" now aware of every other lab.

**Architecture:**
- **Every other lab (Task 1):** the 2025 lab's single "other edition" becomes a list. One helper, `listingsOf`, gives a
  lesson's listings outside its home lab; the lesson page renders one line per listing, the lesson index carries them
  in one `data-places` attribute, `placeLabel` joins them, and the Agenda page renders one grouping per lab, each ending
  in a "Not in this lab" group, so every lesson has one slot in every grouping and one checkbox in the document.
- **The API lab (Task 2):** a third `LABS` entry with `Category.lessons` lists, the same cross-listing machinery as the
  2025 lab (same `Variant` objects, one home per lesson).
- **Lessons (Tasks 3–5):** a spike proves both mechanics on the real stack; then one task per lesson. The SMS provider is
  a third Host on the existing `vendors` stand-in (`needs: vendors`); the shadow API is a portal variant whose mode file
  mounts (or retires) v1.
- **Task 6:** docs, screenshots, the whole suite.
- No new service, port, network, profile, capability or CSP change. No version bump.

**Tech Stack:** Express 5 on Node 24 (presenter, portal, vendors; TypeScript run natively, erasable syntax only,
explicit `.ts` imports), Postgres (portal), `node:test` unit and stack tests, Playwright, ffuf and curl on the
attacker box.

**Spec:** [docs/superpowers/specs/2026-12-14-api-security-lab-design.md](../specs/2026-12-14-api-security-lab-design.md)
(binding, its "Builder check answers" included: they amend the mapping table). Model plan:
[Top 10:2025](2026-12-13-top10-2025-lab.md). Repo rules: `CLAUDE.md` (lesson keys, R1 Demo budget, quote test,
per-mode state, stack lock, containment, "it has to feel real").

---

## Global Constraints

- API category ids are exactly `API1-2023` … `API10-2023` (URL `/c/API1-2023`, content folder `content/API4-2023/`),
  shown as `API1:2023` (`categoryLabel`).
- The lab: `id: "owasp-api-top10-2023"` (exported `LAB_API_2023`), `title: "OWASP API Security Top 10 lab"`,
  `edition: "2023 edition"`, `year: "2023"`, `infoLinkLabel: "Read about it on owasp.org"`, after `owasp-top10-2025`.
  Summary: "The ten categories of the OWASP API Security Top 10 (2023): the OWASP labs' attacks on Nordvik's APIs,
  listed under their API number, and new lessons where the API list has no web counterpart."
- New `Lab` fields: `listedAs` (the lesson page line "In the <listedAs>: …") and `groupingLabel` (the Agenda toggle):
  2021 `"2021 edition"`/`"2021 edition"`, 2025 `"2025 edition"`/`"2025 edition"`, API `"API Security Top 10"`/
  `"API Security 2023"`.
- infoUrls `https://owasp.org/API-Security/editions/2023/en/<slug>/`, slugs: `0xa1-broken-object-level-authorization`,
  `0xa2-broken-authentication`, `0xa3-broken-object-property-level-authorization`,
  `0xa4-unrestricted-resource-consumption`, `0xa5-broken-function-level-authorization`,
  `0xa6-unrestricted-access-to-sensitive-business-flows`, `0xa7-server-side-request-forgery`,
  `0xa8-security-misconfiguration`, `0xa9-improper-inventory-management`, `0xaa-unsafe-consumption-of-apis`.
- Names: Broken Object Level Authorization; Broken Authentication; Broken Object Property Level Authorization;
  Unrestricted Resource Consumption; Broken Function Level Authorization; Unrestricted Access to Sensitive Business
  Flows; Server Side Request Forgery; Security Misconfiguration; Improper Inventory Management; Unsafe Consumption of
  APIs.
- Icons reuse existing files by theme: API1 `a01`, API2 `a07`, API3 `a01`, API4 `a04`, API5 `a01`, API6 `a04`,
  API7 `a10`, API8 `a05`, API9 `a06`, API10 `a08`. No new icon.
- **Mapping, in this order** (the spec's table as amended by builder answer 3; each lesson at most once in the lab;
  31 lessons in all):
  - API1-2023 (2): `idor-invoice-id`, `horizontal-password`;
  - API2-2023 (6): `jwt-alg-none`, `jwt-weak-secret`, `credential-stuffing`, `predictable-reset-token`,
    `mfa-code-brute-force`, `mfa-step-skipped`;
  - API3-2023 (3): `idor-uuid-leak`, `mass-assignment`, `client-trusted-price`;
  - API4-2023 (1): `sms-cost-amplification`;
  - API5-2023 (3): `vertical-admin-api`, `missing-function-check`, `fail-open-authorization`;
  - API6-2023 (4): `coupon-stacking`, `gift-card-race`, `checkout-step-skip`, `points-after-refund`;
  - API7-2023 (8): the eight A10 lessons by `order`;
  - API8-2023 (2): `cors-reflect-origin`, `verbose-errors`;
  - API9-2023 (1): `shadow-api-version`; API10-2023 (1): `unsigned-webhook`.
- The two new lessons have their home in the API lab only; the 2021 and 2025 labs don't list them (builder answer 5).
  No existing lesson's content, URL, fences or behaviour changes.
- Every lesson rule applies to the new lessons: five steps, `guide-<n>-why` on every step, one or two
  `guide-<n>-highlight`, the three `summary-*` keys ≤ 200 characters, R1 ≤ 18 fences / ≤ 10 distinct, the quote test,
  `// VULNERABLE ON PURPOSE: API<n>:2023 <variant>` + `nosemgrep` on Vulnerable and Naive, per-mode state, light-only
  pages with `frame.js` and `data-presenter-origin`, `QUIET` inputs, `type="text" class="masked"` secrets.
- The agenda file format and `v: 1` are unchanged. The grouping choice stays a per-viewer convenience in
  `localStorage["owasptop10.agenda-grouping"]`, now holding a lab id; the legacy values `"2021"` and `"2025"` read as
  `owasp-top10-2021` and `owasp-top10-2025`; anything else is the first lab's.
- The presenter stays safe: `html` tag on the server, `textContent` on the client, no `innerHTML`, CSP unchanged.
- Containment unchanged: the only compose edits are two environment variables (`SMS_CLIENTS` on `vendors`, `SMS_URL`
  on `portal`) and comments; `npm run test:containment` passes untouched.
- Stack and browser tests only under the machine-wide stack lock
  (`/Users/zeta/Desktop/code/OWASPtop10/.superpowers/stack.lock`, CLAUDE.md); rebuild from this worktree with
  `--force-recreate`, all three profiles.
- No version bump; CHANGELOG entries under "Unreleased".

## Review Focus

1. **A parallel SMS loop against Fixed** (`curl -Z --parallel-max 20` of 40 requests for one customer, and of 40 spread
   over the four customers with numbers). Expected: never more than 3 texts per customer in 15 minutes and 20 per mode
   per day: the check and the record run under one per-scope advisory lock, so no race overshoots. Owner: Task 4,
   stack test.
2. **Bad SMS request bodies** (no body, a form-encoded body, `{"customer":["erik.lund"]}`, `{"customer":42}`, a
   65-character name, `{"customer":"Erik.Lund"}`, malformed JSON, a 2 KiB body, an unknown customer). Expected: a 400
   JSON error for the malformed ones and the neutral 202 for a well-formed unknown name, in every mode; nothing sent,
   nothing recorded, never a 500 or the HTML error page, and the 202 body identical for known and unknown names. Owner:
   Task 4, unit and stack tests.
3. **The provider down or at its cap.** Expected: `POST api/sign-in/sms` answers 503
   `{"error":"We couldn't send a code right now. Try again later."}` within 2 s and records nothing; Messaging costs
   says "The SMS provider isn't answering right now."; never a 500 or a hang. Owner: Task 4 (unit with a stub provider;
   stack test at the 500-message cap).
4. **Path and id variants on the shadow API** (`api/V1/invoices/1`, `api/v1/invoices/1/`, `api/v1/invoices/1/pdf/`,
   `api/v1.0/invoices/1`, `api/v1//invoices/1`, `api/v3/invoices/1`, ids `0`, `abc`, `1e3`, `-1`, `1234567`).
   Expected: JSON answers only (404 `no such endpoint` / `invoice not found`, or 410), never the portal's HTML error
   page; Fixed never returns invoice data for any v1 form; Naive only through the pdf route; v2 never another
   customer's invoice. Owner: Task 5, stack test.
5. **Stored grouping values and storage that throws** (`"2025"`, `"2021"`, `"owasp-api-top10-2023"`, `"garbage"`,
   `"__proto__"`, a throwing getter). Expected: legacy values map, an unknown value is the 2021 grouping, a throwing
   storage still shows the 2021 grouping and the toggle still regroups; exactly one `#pick-<id>` per lesson in every
   grouping. Owner: Task 1 (unit for `groupingFrom`, browser for the page), Task 2 (the third option).

---

### Task 1: Every other lab: lesson lines, index places, labels and groupings

**Files:**
- Modify: `presenter/src/catalog/labs.ts` (`Lab.listedAs`, `Lab.groupingLabel` on both labs),
  `presenter/shared/category-label.ts`, `presenter/src/content/load.ts`, `presenter/src/app.ts`,
  `presenter/src/views/variant.ts`, `presenter/src/views/agenda.ts`, `presenter/src/views/presenter-window.ts`,
  `presenter/client/agenda-model.ts`, `presenter/client/lesson-index.ts`, `presenter/client/agenda-page.ts`,
  `presenter/public/css/app.css` (the "Not in this lab" legend)
- Test: `test/unit/category-label.test.ts`, `test/unit/agenda-model.test.ts`, `test/unit/presenter-pages.test.ts`,
  `test/unit/content-load.test.ts`, `test/browser/agenda.spec.ts`, `test/browser/presenter-window.spec.ts`

**Interfaces:**
- Consumes: `CatalogEntry.shown/label/code/labId`, `listingIn`, `LABS`.
- Produces:
  - `CATEGORY_ID = /^(?:A\d{2}|(?:A\d{2}|API\d{1,2})-\d{4})$/` and the widened label pattern
    `/^(A\d{2}|API\d{1,2})-(\d{4})$/` in `category-label.ts`: `categoryLabel("API1-2023")` → `"API1:2023"`,
    `categoryCode("API10-2023", "2023")` → `"API10:2023"`.
  - `placeLabel(p: { category: string; categoryName: string; places?: readonly string[] }): string` →
    `"<label(category)> <categoryName>"` then `" · <label(place)>"` for each place that is not `category`. Replaces the
    `category2025` parameter.
  - `listingsOf(catalog: CatalogEntry[], lessonId: string): CatalogEntry[]` in `load.ts`: every entry outside the
    lesson's home lab whose `shown` holds it, in catalog (lab) order; `[]` for an unknown id.
  - `VariantViewData.alsoIn: Array<{ entry: CatalogEntry; lab: Lab }>` (was one optional value).
  - Lesson index `li` gains `data-places="<id> <id>"` (the `listingsOf` ids, space-separated; the attribute is left
    out when empty) and loses `data-category-2025` / `data-category-2025-name`. `IndexEntry.places: string[]` (always
    present; tokens failing `CATEGORY_ID` and repeats dropped, at most 8) replaces `category2025`/`category2025Name`.
  - `groupingFrom(stored: string | null, labIds: readonly string[]): string` in `agenda-model.ts` (pure): a stored lab
    id in `labIds` → itself; `"2021"` → `"owasp-top10-2021"`, `"2025"` → `"owasp-top10-2025"` when present; else
    `labIds[0]`.
  - `applyGrouping(root: ParentNode, grouping: string): void` (the type `Grouping` goes; the logic is unchanged).
  - Picker markup: one radio per lab that lists lessons (`value="<lab id>"`, `id="agenda-grouping-<lab id>"`, label
    `groupingLabel`, the first checked) and one `div.agenda-grouping-list[data-agenda-grouping="<lab id>"]` per lab (all
    but the first `hidden`): that lab's entries with `shown`, then, when any lesson isn't listed there, a
    `fieldset.agenda-category[data-agenda-category="none"]` whose legend is `Not in this lab` with the count, holding a
    slot for each such lesson in catalog home order. The picks (checkboxes) start in the first lab's list. The radios
    render only when more than one lab lists lessons.

- [ ] **Step 1: Write the failing tests**
  - `category-label.test.ts`: the two label cases above; `placeLabel` for `ssrf-link-preview` with
    `places: ["A01-2025"]` → `"A10 Server-Side Request Forgery · A01:2025"` (the 2025 string, unchanged); with
    `["A01-2025", "API7-2023"]` → `"… · A01:2025 · API7:2023"`; home `A10-2025` with `places: ["API5-2023"]` →
    `"A10:2025 Mishandling of Exceptional Conditions · API5:2023"`; no places → the home alone; `CATEGORY_ID` accepts
    `A01`, `A01-2025`, `API10-2023` and refuses `API0x`, `a01`, `API1-23`, `A1`.
  - `agenda-model.test.ts`: `readLessonIndex` reads `data-places="A01-2025 API1-2023"` into `places` in order, drops
    `x<y`, `api1-2023` and a repeat, and gives `[]` without the attribute (the old `category2025` test becomes this);
    `groupingFrom` for `"2025"`, `"2021"`, a present lab id, `"garbage"`, `"__proto__"`, `null` (Review Focus 5).
  - `content-load.test.ts` (fixture: three labs, the third listing a 2021 lesson and a 2025-home lesson):
    `listingsOf` gives both other labs for the 2021 lesson, only the third for the 2025-home lesson, `[]` for unknown.
  - `presenter-pages.test.ts` (real content, two labs at this point): `/v/ssrf-link-preview` still has exactly one
    `p.lesson-also` with the 2025 text and link it has today; the index `li[data-id="ssrf-link-preview"]` has
    `data-places="A01-2025"`, `verbose-errors` `data-places="A10-2025"`, `fail-open-authorization` no `data-places`
    (its only listing is its home lab); `/presenter-window?lesson=ssrf-link-preview` still shows
    "A10 Server-Side Request Forgery · A01:2025"; `/agenda` has two radios, labels "2021 edition" and "2025 edition";
    the 2021 grouping ends in "Not in this lab" with 2 slots (`fail-open-authorization`, `transfer-without-rollback`)
    and has no A10:2025 fieldset; the 2025 grouping has no "Not in this lab"; every lesson has exactly one
    `data-pick-slot` per grouping and one `#pick-<id>` in the document. With the fixture's three labs: one
    `p.lesson-also` per listing, in lab order.
  - `agenda.spec.ts` (Chromium): the existing 2025 cases pass with the stored value `"2025"` (legacy) and with
    `"owasp-top10-2025"`; ticking `fail-open-authorization` under "Not in this lab", toggling to 2025 and back keeps it
    ticked and the talk's rows unchanged; a throwing `localStorage` getter shows the 2021 grouping and the toggle still
    regroups.
  - `presenter-window.spec.ts`: unchanged assertions pass.
- [ ] **Step 2: Run** `node --test test/unit/category-label.test.ts test/unit/agenda-model.test.ts test/unit/content-load.test.ts test/unit/presenter-pages.test.ts` → FAIL (`listingsOf`, `groupingFrom` missing; old attributes).
- [ ] **Step 3: Implement.** `app.ts` builds `alsoIn` from `listingsOf` with each entry's `Lab`; `variant.ts` renders
  `In the <lab.listedAs>: <a href="/c/<id>"><label> <name></a>` once per item, after `div.lesson-title` (the projector
  rule hiding `.lesson-also` covers all). `presenter-window.ts` and the talk's rows pass `places`. `initGrouping` reads
  the radios' values, calls `groupingFrom` on the stored value (every storage access in `try`), writes the lab id on
  change. Keep `listingIn` (callers outside the index still use it).
- [ ] **Step 4: Run** Step 2's command and `npm run check` → PASS; under the lock,
  `npx playwright test test/browser/agenda.spec.ts test/browser/presenter-window.spec.ts test/browser/projector-layout.spec.ts` → PASS.
- [ ] **Step 5: Commit** the files above; "Labs: every other lab's listing on lessons, the index and the agenda".

### Task 2: The API Security lab's catalog and home page

**Files:**
- Create: `presenter/src/catalog/owasp-api-2023.ts`, `test/unit/catalog-api-2023.test.ts`
- Modify: `presenter/src/catalog/labs.ts` (`LAB_API_2023`, the third lab), `presenter/src/views/about.ts` ("three
  labs"), `test/unit/catalog-2025.test.ts` (`LABS` ids now three), `test/unit/presenter-pages.test.ts`,
  `test/browser/home.spec.ts`, `test/browser/agenda.spec.ts`

**Interfaces:**
- Consumes: Task 1's `listingsOf`, `placeLabel`, groupings; `Category.lessons`.
- Produces: `OWASP_API_2023_CATEGORIES: readonly Category[]` (the mapping, with `API4-2023` and `API9-2023` at
  `lessons: []` until Tasks 4 and 5); `LAB_API_2023 = "owasp-api-top10-2023"`.

Category summaries (one sentence each): API1 "An API returns or changes an object by the id the caller sends, without
checking it is theirs."; API2 "Tokens, sign-ins, codes and resets that an attacker can forge, guess or skip."; API3 "An
API exposes or accepts object fields the caller should never see or set."; API4 "Nothing limits how often a caller may
spend the API's resources, or the money they cost."; API5 "An API's administrative functions answer callers who aren't
administrators."; API6 "A business flow trusts that callers use it once, in order and at human speed."; API7 "The API
fetches a URL the caller supplies and reaches systems the caller can't."; API8 "Settings and error handling expose the
API to other origins or reveal its internals."; API9 "Old or undocumented API versions keep answering after everyone
forgot them."; API10 "The API trusts what a third party sends it without checking who sent it."

- [ ] **Step 1: Write the failing tests**
  - `catalog-api-2023.test.ts`: the lab's id, title, edition, year, `listedAs`, `groupingLabel`, place after the 2025
    lab; ten categories with the ids, names, infoUrls and icons of Global Constraints, each with a summary sentence and
    a `lessons` array; over the real content: `shown` lengths `[2, 6, 3, 0, 3, 4, 8, 2, 0, 1]`; **every listed id
    exists and appears exactly once in the lab** (an explicit test besides the loader's check); each entry's `shown`
    ids equal its `lessons`; the API7 list equals the A10 entry's `variants` ids in order; the entries' variants are
    the home objects (`===`); `listingsOf(catalog, "idor-invoice-id")` ids are `["A01-2025", "API1-2023"]`,
    `fail-open-authorization` → `["API5-2023"]`, `token-in-localstorage` → `["A04-2025"]` (dropped from API8 by
    builder answer 3), `unsigned-update` → `["A08-2025"]`; the total of homes stays 89.
  - `catalog-2025.test.ts`: `LABS` ids are the three; its other assertions unchanged.
  - `presenter-pages.test.ts`: `/` has three `section.lab`, the third `#lab-owasp-api-top10-2023` with ten cards, API1
    "2 variants", API4 and API9 "Coming soon"; `/c/API1-2023` answers 200 with crumb "OWASP API Security Top 10 lab",
    two rows, each with `p.variant-origin` "From A01:2021 Broken Access Control"; `/c/API5-2023`'s third row "From
    A10:2025 Mishandling of Exceptional Conditions"; `/v/idor-invoice-id` has two `p.lesson-also`, the 2025 line, then
    `In the API Security Top 10: <a href="/c/API1-2023">API1:2023 Broken Object Level Authorization</a>`; the index's
    `idor-invoice-id` has `data-places="A01-2025 API1-2023"`; the presenter window for it shows "A01 Broken Access
    Control · A01:2025 · API1:2023"; `/agenda` has three radios ("2021 edition", "2025 edition", "API Security 2023"),
    the API grouping's API1:2023 fieldset has 2 slots and its "Not in this lab" 60.
  - `home.spec.ts`: three lab sections. `agenda.spec.ts`: choosing "API Security 2023" shows 29 picks under API
    categories and 60 under "Not in this lab", one `#pick-<id>` per lesson, ticks and rows kept; reload keeps the
    choice; stored `"owasp-api-top10-2023"` opens on it (Review Focus 5).
- [ ] **Step 2: Run** `node --test test/unit/catalog-api-2023.test.ts test/unit/presenter-pages.test.ts` → FAIL.
- [ ] **Step 3: Implement** the catalog file (a `category(n, name, slug, icon, summary, lessons)` helper building
  `API<n>-2023` and the infoUrl) and the lab entry.
- [ ] **Step 4: Run** Step 2's command and `npm run check` → PASS; under the lock,
  `npx playwright test test/browser/home.spec.ts test/browser/agenda.spec.ts` → PASS.
- [ ] **Step 5: Commit** "API Security lab: the catalog and the home page".

### Task 3: Spike: both new lessons' mechanics on the real stack

**Files:** none committed. Record results in `.superpowers/sdd/2026-12-14-api-security/spikes.md` in the main checkout
(uncommitted); scratch code on a throwaway branch.

- [ ] **Step 1: Spikes**, under the stack lock, all three profiles up:
  1. **Vendors from the portal, by Host.** A scratch `api.fjordtext.example` route on `vendors` that counts per mode;
     from the portal container, `node:http` `request({ host: "10.68.0.18", headers: { host: "api.fjordtext.example" } })`
     reaches it (fetch can't set `Host`: use `node:http`, as the shop's `cdn/` does). From the attacker box the same
     request is refused once the route checks `SMS_CLIENTS` (403). Time 250 sequential portal → vendors round trips
     through a scratch portal route driven by one curl loop from the attacker box: note the seconds (must be well under
     type mode's 90 s), and that 250 trace notes reach the trace strip without the intake refusing any.
  2. **`trust proxy` on one sub-app.** A scratch `express()` sub-app with `set("trust proxy", true)` mounted on a
     portal mode router: `req.ip` there is the left-most `X-Forwarded-For` (`10.0.0.7` for
     `-H 'X-Forwarded-For: 10.0.0.7'`); a route on the parent router in the same request sees the socket address; a
     sibling mode's router is unaffected.
  3. **v1 and v2 routes.** On a `createPortal` router: `api.all(["/api/v1", "/api/v1/*splat"], gone)` answers
     `api/v1/x`, `api/V1/invoices/1` (routing is case-insensitive) and `api/v1/invoices/1/pdf/`; an
     `api.get("/api/v1/invoices/:id", gone)` beside an `api.get("/api/v1/invoices/:id/pdf", …)` answers each
     separately; a trailing `api.all("/api/*splat", notFound)` runs after both and before the portal's own 404.
  4. **Naive's forgotten pdf.** A scratch uncompressed PDF (one page, Helvetica) served as `application/pdf`;
     `curl -s -b ~/naive.jar …/pdf | grep -a Tj` prints one `(…) Tj` line per text line, each under 60 columns, and the
     stage's terminal highlight finds `(Billed to: Erik Lund, Uppsala) Tj`; `ffuf -s -mc 200 -w <list> -u
     …/api/v1/invoices/1/FUZZ -b "$(jar-cookie.py ~/naive.jar)"` prints exactly `pdf`.
  5. **The bill's figures.** `sekOre` output for 250, 255 and 3 messages at 89 öre (`222.50 SEK`, `226.95 SEK`,
     `2.67 SEK`) sits in one text node of the Messaging costs summary, so `guide-5-highlight` matches.
- [ ] **Step 2:** Write the settled facts and the highlight texts into the ledger. If spike 2 or 3 fails, stop and report
  before Task 4 (the spec's pause rule); don't invent another bypass.
- [ ] **Step 3:** No commit; delete the scratch branch, rebuild the stack from main's images if the spike swapped them.

### Task 4: `sms-cost-amplification` (portal + vendors, API4)

**Lesson:** `content/API4-2023/resource-consumption/sms-cost-amplification.md`; `id: sms-cost-amplification`,
`category: API4-2023`, `vulnerability: Unlimited paid messages`, `title: A sign-in code that runs up the SMS bill`,
`target: portal`, `entry: login`, `modes: vulnerable, naive, fixed`, `order: 10`, `needs: vendors`,
`reset-before: true`, `cwe: CWE-770`, `severity: 2`, `severity_reason: Anyone, signed out, runs up Nordvik's SMS bill
and floods a customer's phone`, `cheatsheet:
https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html`,
`source: portal/src/variants/sms-cost-amplification`.

**Files:**
- Create: `targets/services/src/vendors/sms.ts`;
  `targets/portal/src/variants/sms-cost-amplification/{sms.ts,provider.ts,vulnerable.ts,naive.ts,fixed.ts}`; the
  lesson file; `test/unit/vendors-sms.test.ts`, `test/unit/portal-api-2023.test.ts`,
  `test/stack/api-2023-sms-cost-amplification.test.ts`, `test/browser/api-2023.spec.ts`
- Modify: `targets/services/src/vendors.ts` (route `SMS_HOST`, `SMS_CLIENTS` required like `CDN_UPLOADERS`, reset),
  `docker-compose.yml` (vendors `SMS_CLIENTS: 10.68.0.12`, portal `SMS_URL: http://10.68.0.18`, both comments),
  `targets/portal/db/init.sql`, `targets/portal/src/variants/index.ts`, `presenter/src/config.ts` (vendors
  `resetsWith: ["shop", "intranet", "portal"]`), `test/unit/presenter-optional.test.ts`, `test/stack/helpers.ts`
  (`resetSmsLesson`), `presenter/src/catalog/owasp-api-2023.ts` (API4's `lessons`), `test/unit/catalog-api-2023.test.ts`
  (API4 → 1), `test/unit/catalog-2025.test.ts` and `test/unit/demo-budget.test.ts` (homes 89 → 90),
  `test/unit/agenda-content.test.ts` (RESET_FIRST gains it: fifteen), `test/unit/lesson-quotes.test.ts`
  (`API4_2023 = ["resource-consumption"]` and "every directory under content/API4-2023 is one of them")

**Provider (`vendors/sms.ts`, Fjordtext SMS at Host `api.fjordtext.example`):**
- `SMS_HOST = "api.fjordtext.example"`, `SMS_KEY = "DEMO-FJORDTEXT-KEY-NOT-REAL"` (`secret-scan:allow`),
  `PRICE_ORE = 89`, `MAX_PER_MODE = 500`, `MODES`.
- `createSms(o: { clients: ReadonlySet<string> }): { router: Router; reset(): void }`; every route answers 403
  `{"error":"unknown client"}` to an address outside `clients`, then 401 without `Authorization: Bearer <SMS_KEY>`
  (constant-time compare):
  - `POST /v1/<mode>/messages` JSON ≤ 2 KiB `{"to": "^\+46\d{9}$", "text": 1..160 chars}` → 201
    `{"id":"msg-<n>","to":…,"price_ore":89}`; a mode's 501st message → 429 `{"error":"monthly message limit reached"}`
    (the lab's bound); anything else malformed → 400;
  - `GET /v1/<mode>/usage` → 200 `{"messages":n,"cost_ore":n*89,"limit":500,"recipients":[{"to":…,"messages":k}]}`,
    recipients by count, then number.
- State in memory per mode; `reset()` empties it; `/__reset` on loopback resets it with the CDN and npm.

**Portal (`variants/sms-cost-amplification/`):**
- Seed (`init.sql`): `sms_phones (scope VARCHAR(64), customer_id INT REFERENCES customers(id), phone VARCHAR(16) NOT
  NULL, PRIMARY KEY (scope, customer_id))` for the three scopes `sms-cost-amplification/<mode>`: erik.lund
  `+46701740606`, anna.berg `+46701740607`, sofia.nyman `+46701740608`, lars.holm `+46701740609` (PTS's numbers for
  fiction; admin has none); `sms_sends (id SERIAL PRIMARY KEY, scope VARCHAR(64) NOT NULL, customer_id INT NOT NULL,
  client VARCHAR(64) NOT NULL, code CHAR(6) NOT NULL, attempts INT NOT NULL DEFAULT 0, sent_at TIMESTAMPTZ NOT NULL
  DEFAULT now())`; `GRANT SELECT ON sms_phones`, `GRANT SELECT, INSERT, UPDATE ON sms_sends`, its sequence.
- `provider.ts`: `interface SmsProvider { send(mode: Mode, to: string, text: string): Promise<"sent" | "refused" |
  "down">; usage(mode: Mode): Promise<Usage | null> }`, `smsProvider(url: string | undefined): SmsProvider` over
  `node:http` with `Host: api.fjordtext.example`, the key, a 2 s timeout and 16 KiB answers (unset URL → `"down"` /
  `null`); `sekOre(ore: number): string` (`22250` → `"222.50 SEK"`, thousands with a space as `sek()` does).
- `sms.ts` (safe plumbing, the same in every mode):
  - `interface SentLog { byClient(client: string, minutes: number): Promise<number>; byCustomer(customerId: number,
    minutes: number): Promise<number>; today(): Promise<number> }` (counts of this scope's `sms_sends`; `today` since
    `date_trunc('day', now())`);
  - `interface SmsPolicy { configure?(api: Express): void; mayText(req: Request, customerId: number, sent: SentLog):
    Promise<boolean> }`;
  - `parseSmsRequest(body: unknown): { customer: string } | null` — a plain object with exactly one key `customer`, a
    string matching `^[a-z0-9._-]{1,64}$`;
  - `smsRouter(deps: PortalDeps, policy: SmsPolicy, provider?: SmsProvider): Router` — `createPortal(deps, {
    officeLinks: [{ href: "/messaging", label: "Messaging costs" }], signIn })`, where `signIn` accepts a live code as
    the `secret` (six digits: the customer's newest code of this scope under 10 minutes old with `attempts < 5`,
    compared with `timingSafeEqual`, each try counted; else the default password sign-in). The API is an `express()`
    sub-app (`policy.configure?.(api)`, `express.json({ limit: "1kb", strict: true })`) mounted on the router:
    `POST api/sign-in/sms` → malformed: 400 `{"error":"Send {\"customer\": \"<your customer name>\"} as JSON."}`; a
    customer without a number in this scope: 202 neutral, nothing sent; else, in one transaction holding
    `pg_advisory_xact_lock(hashtext(<scope>))`: `policy.mayText(req, id, log)` false → 429
    `{"error":"Too many codes requested. Try again later."}`; true → a `randomInt` six-digit code, the provider's
    `send` with `Your Nordvik sign-in code is <code>. It expires in 10 minutes.`, `"sent"` → insert the row (`client`
    = `req.ip`) and 202 `{"status":"If the account has a phone number on file, we've texted it a code."}`, else 503
    (Review Focus 3). One trace `note` per request: `sms: customer=<name> → sent|limited|no number|provider down`.
    The web form `GET/POST login/code` ("Sign in with a text message", a `customer` field, "Text me a code") runs the
    same send and then shows the code form posting to `login` (`customer`, `secret`). `GET messaging` (admin; a
    customer gets 403 "Messaging costs are for Nordvik's back office."): heading "Messaging costs", "Fjordtext SMS ·
    this month", the summary `<n> messages · <sekOre> ` in one text node, then a table Customer · Number · Messages ·
    Cost (numbers mapped through `sms_phones`, else "Unknown number"); provider down: "The SMS provider isn't
    answering right now."
- Mode files (the Fix diff): `export const policy: SmsPolicy`, registered as `(deps) => smsRouter(deps, policy)`.
  - vulnerable: `mayText: async () => true` (a "codes are cheap, and customers who don't get one call support"
    comment);
  - naive: `configure(api) { api.set("trust proxy", true) }`; `mayText: async (req, _id, sent) =>
    (await sent.byClient(req.ip ?? "", 1)) < 5`;
  - fixed: `mayText: async (_req, id, sent) => (await sent.byCustomer(id, 15)) < 3 && (await sent.today()) < 20`
    (`PER_CUSTOMER = 3`, `WINDOW_MINUTES = 15`, `DAILY_BUDGET = 20`; no `configure`).

**Demo fences** (15 in all, 5 distinct; the admin is `admin` / `nordvik-admin-demo-only`; `<loop>` is
`for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST
http://portal:3000/v/sms-cost-amplification/<mode>/api/sign-in/sms -H 'content-type: application/json' -d
'{"customer":"erik.lund"}'; done | sort | uniq -c`; `<xff loop>` adds `-H "X-Forwarded-For: 10.0.0.$i"`):

| # | part | kind | text → the room sees |
|---|---|---|---|
| 1–2 | V | victim (`customer`, `secret` + submit) | the back office |
| 3 | V | victim-link | `messaging` → "0 messages · 0.00 SEK" |
| 4 | V | attacker-terminal | `<loop>` → `250 202` |
| 5 | V | victim-link | `messaging` → "250 messages · 222.50 SEK", Erik Lund 250 (highlight) |
| 6–7 | N | victim | admin sign-in |
| 8 | N | attacker-terminal | `<loop>` → `5 202`, `245 429` |
| 9 | N | attacker-terminal | `<xff loop>` → `250 202` |
| 10 | N | victim-link | `messaging` → "255 messages · 226.95 SEK" |
| 11–12 | F | victim | admin sign-in |
| 13 | F | attacker-terminal | `<loop>` → `3 202`, `247 429` |
| 14 | F | attacker-terminal | `<xff loop>` → `250 429` |
| 15 | F | victim-link | `messaging` → "3 messages · 2.67 SEK" |

Keys: `guide-<n>-field`/`-submit` for the sign-ins, a `guide-<n>-why` on all
fifteen, `guide-5-highlight: 222.50 SEK` (the spike's text). `summary-vulnerability: The sign-in API texts a code to any
customer on request, and nothing limits how often: every text is billed to Nordvik.`; `summary-exploit: A signed-out
loop of 250 requests texts Erik 250 times and adds 222.50 SEK to the bill; Naive's per-address limit falls to a new
X-Forwarded-For each time.`; `summary-fix: Fixed limits codes per customer (3 in 15 minutes) and per day (20 in all),
counted by the server, never by a header the caller writes.` The What says the provider is Fjordtext, bills 0.89 SEK a
text, and "Each mode keeps its own bill. After a run it has grown: Reset before presenting this again."; the Why quotes
each mode's `mayText` line and Naive's `trust proxy` line; the Recap links
`https://cwe.mitre.org/data/definitions/770.html` and the cheat sheet.

- [ ] **Step 1: Write the failing tests**
  - `vendors-sms.test.ts` (the router on an ephemeral port, `clients` = loopback): 403 for another client (a router
    built with `clients` lacking loopback); 401 without or with a wrong key; a send → 201 and usage 1 message, 89 öre;
    the 501st → 429 and usage stays 500; a bad `to` (`+4670`, `0701740606`), empty or 161-character `text`, a 3 KiB
    body → 400; modes are separate; `reset()` empties them.
  - `portal-api-2023.test.ts`: `parseSmsRequest` accepts `{customer:"erik.lund"}` and refuses every Review Focus 2
    shape; each mode's `policy.mayText` against a fake `SentLog`: vulnerable always true; naive true at 4 by client and
    false at 5, never reading the customer; fixed false at 3 by customer or 20 today, true at 2/19; naive's `configure`
    sets `trust proxy` on the app it's given and fixed has none; `sekOre` for 0, 89, 22250, 123456 (`"1 234.56 SEK"`);
    `smsRouter` with a stub provider answering `"down"` → 503 body above and no `sms_sends` insert (a fake pool).
  - `api-2023-sms-cost-amplification.test.ts` (`resetSmsLesson()` before each: delete the scopes' `sms_sends`, reset
    vendors through `loopbackHook("vendors", VENDORS_RESET)`; `requireService("vendors")`): per mode, one request for
    `erik.lund` → 202 with the neutral body and provider usage 1 to `+46701740606`; then the code from `sms_sends` signs
    Erik in at `login` (lands on My invoices), a wrong code five times then the right one is refused (Review Focus 2's
    honest path); an unknown name → the identical 202 body, usage unchanged. Vulnerable: 30 requests → 30 × 202, usage
    30; the admin's `messaging` shows "30 messages · 26.70 SEK" and "Erik Lund"; 505 requests → 500 × 202, then 503,
    usage 500. Naive: 10 plain → 5 × 202 + 5 × 429; 10 with `X-Forwarded-For: 10.0.0.<i>` → 10 × 202. Fixed: 10 plain →
    3 × 202 + 7 × 429; 10 with the header → 10 × 429; anna.berg still gets 3; with 18 rows of today inserted (backdated
    20 minutes, other customers) the next two sends pass and the third is 429 (the budget); the parallel runs of Review
    Focus 1 stay within 3 and 20. Every Review Focus 2 body → 400 or the neutral 202, nothing recorded. Anna (a
    customer) on `messaging` → 403; signed out → the sign-in redirect. Another mode's bill is unchanged by each attack.
  - `api-2023.spec.ts`: a case row per mode (the bill's summary text in the Victim frame after the mode's loops run
    through the terminal API; no page scroll at 1280×800 and 1920×950).
- [ ] **Step 2: Run** `node --test test/unit/vendors-sms.test.ts test/unit/portal-api-2023.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Implement** the provider, the plumbing, the three mode files with markers and `nosemgrep` lines, the
  seed, the registration, the compose variables, `resetsWith`, the reset helper, the lesson, the catalog entry and the
  unit-test updates.
- [ ] **Step 4: Run** `npm run check` and `npm run test:containment` → PASS (containment unchanged). Under the lock:
  `docker compose --profile a06 --profile a08 --profile a09 up -d --build --force-recreate --wait postgres portal vendors`,
  then the stack file, `HIGHLIGHT_ONLY=sms-cost-amplification node --test test/stack/guide-highlights.test.ts`,
  `node --test test/stack/guide-fields.test.ts` and the browser rows → PASS. Press the lesson's Reset with vendors
  running: the bill is back to 0 (the portal's Reset restarts vendors); with vendors stopped the lesson's Victim pane
  names it and its start command.
- [ ] **Step 5: Commit** "API4:2023 SMS cost amplification: a sign-in code that runs up the bill".

### Task 5: `shadow-api-version` (portal, API9)

**Lesson:** `content/API9-2023/inventory/shadow-api-version.md`; `id: shadow-api-version`, `category: API9-2023`,
`vulnerability: A forgotten API version`, `title: The old API that still answers`, `target: portal`,
`entry: developers`, `modes: vulnerable, naive, fixed`, `order: 10`, `cwe: CWE-1059`, `severity: 4`,
`severity_reason: Any customer reads every customer's invoices through the old API`, `cheatsheet:
https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html`,
`source: portal/src/variants/shadow-api-version`. No `reset-before` (nothing is written).

**Files:**
- Create: `targets/portal/src/variants/shadow-api-version/{api.ts,pdf.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `attacker/wordlists/api-endpoints.txt`, the lesson file, `test/unit/portal-shadow-api.test.ts`,
  `test/stack/api-2023-shadow-api-version.test.ts`
- Modify: `targets/portal/src/variants/index.ts`, `test/browser/api-2023.spec.ts`,
  `presenter/src/catalog/owasp-api-2023.ts` (API9's `lessons`), `test/unit/catalog-api-2023.test.ts` (API9 → 1, the
  lengths `[2, 6, 3, 1, 3, 4, 8, 2, 1, 1]`, "Not in this lab" stays 60), `test/unit/catalog-2025.test.ts` and
  `test/unit/demo-budget.test.ts` (90 → 91), `test/unit/lesson-quotes.test.ts` (`API9_2023 = ["inventory"]` and its
  directory test)

**Interfaces:**
- Produces (`api.ts`, safe plumbing):
  - `invoiceJson(inv: InvoiceRow): { id; number; customer; email; city; description; amount_sek; status; issued; due }`
    (`customer` = `full_name`, dates `YYYY-MM-DD`); every answer `JSON.stringify(body, null, 2) + "\n"`,
    `application/json; charset=utf-8`, `no-store` (one key per line, so a terminal highlight finds it);
  - `interface V1Kit { user(req: Request, res: Response): SessionUser | undefined; anyInvoice(req: Request):
    Promise<InvoiceRow | undefined>; sendInvoice(res: Response, inv: InvoiceRow | undefined): void; sendPdf(res:
    Response, inv: InvoiceRow | undefined): void; gone: RequestHandler }` — `user` answers 401 `{"error":"sign in
    first"}` when there is no session (`portal.admitted`); `anyInvoice` loads `:id` (`^\d{1,6}$`, else undefined) with
    `loadInvoice` and no owner; `send*` answer 404 `{"error":"invoice not found"}` for undefined; `gone` answers 410
    `{"error":"API v1 is retired. Use /api/v2/."}`;
  - `type MountV1 = (api: Router, kit: V1Kit) => void`;
  - `apiRouter(deps: PortalDeps, mountV1: MountV1): Router` — `createPortal(deps, { links: [{ href: "/developers",
    label: "Developers" }] })`; `GET developers` (public, light, `frame.js`): "Nordvik Customer API", the v2 endpoints
    `GET /api/v2/invoices` and `GET /api/v2/invoices/{id}` ("Signed in with your portal session"), and "Changes": "March
    2021: API v2 replaces API v1, which the Nordvik app 3.x used."; `GET api/v2/invoices` (the caller's own, as JSON)
    and `GET api/v2/invoices/:id` (`ownInvoice`, so another customer's id is 404); then `mountV1(p.router, kit)`; then
    `p.router.all("/api/*splat", …)` → 404 `{"error":"no such endpoint"}` (Review Focus 4).
- `pdf.ts`: `invoicePdf(inv: InvoiceRow): Buffer` — PDF 1.4, one A4 page, Helvetica 11, an uncompressed content
  stream, a correct xref; text lines `Nordvik AB`, `Invoice <number>`, `Billed to: <full_name>, <city>`,
  `<description>: <amount> SEK`, `Issued <issued>, due <due>, <status>`; `pdfString(s: string): string` escapes `\`,
  `(` and `)` and turns anything outside printable ASCII into `?`. Served as `application/pdf`,
  `Content-Disposition: inline; filename="<number>.pdf"`.
- Mode files (the Fix diff): `export const mountV1: MountV1`, registered as `(deps) => apiRouter(deps, mountV1)`.
  - vulnerable: `api.get("/api/v1/invoices/:id", …)` and `api.get("/api/v1/invoices/:id/pdf", …)`, each
    `kit.user` then `kit.sendInvoice` / `kit.sendPdf` of `await kit.anyInvoice(req)` (a "the Nordvik app 3.x still
    calls these" comment);
  - naive: `api.get("/api/v1/invoices/:id", kit.gone)` and the pdf route as in vulnerable (a "v1 retired: the app 3.x
    is gone" comment);
  - fixed: `api.all(["/api/v1", "/api/v1/*splat"], kit.gone)`.
- `api-endpoints.txt` (self-authored, 30 to 40 lines): `attachments`, `download`, `export`, `history`, `items`, `lines`,
  `pdf`, `print`, `receipt`, `share`, `status`, … (no other entry that one of the routes answers 200).

**Demo fences** (12 in all, 7 distinct; Anna `anna.berg` / `midsommar-pole-7`; `<base>` is
`http://portal:3000/v/shadow-api-version/<mode>`; invoice 1 is Erik's NV-2021-0101):

| # | part | kind | text → the room sees |
|---|---|---|---|
| 1 | V | victim-link | `developers` → the API reference and its Changes line |
| 2 | V | attacker-terminal | `portal-login.py shadow-api-version/vulnerable anna.berg midsommar-pole-7` |
| 3 | V | attacker-terminal | `curl -s -b ~/vulnerable.jar <base>/api/v2/invoices/1` → `"error": "invoice not found"` |
| 4 | V | attacker-terminal | `curl -s -b ~/vulnerable.jar <base>/api/v1/invoices/1` → Erik's invoice (highlight `"customer": "Erik Lund"`) |
| 5 | N | attacker-terminal | sign-in, `~/naive.jar` |
| 6 | N | attacker-terminal | v1 invoice → `"error": "API v1 is retired. Use /api/v2/."` |
| 7 | N | attacker-terminal | `ffuf -s -mc 200 -w /opt/wordlists/api-endpoints.txt -u <base>/api/v1/invoices/1/FUZZ -b "$(jar-cookie.py ~/naive.jar)"` → `pdf` |
| 8 | N | attacker-terminal | `curl -s -b ~/naive.jar <base>/api/v1/invoices/1/pdf \| grep -a Tj` (the table escapes the pipe) → (highlight `(Billed to: Erik Lund, Uppsala) Tj`) |
| 9 | F | attacker-terminal | sign-in |
| 10 | F | attacker-terminal | v1 invoice → 410 |
| 11 | F | attacker-terminal | `curl -s -b ~/fixed.jar <base>/api/v1/invoices/1/pdf` → 410 |
| 12 | F | attacker-terminal | v2 invoice 1 → `invoice not found` |

Keys: a `guide-<n>-why` on all twelve, `guide-4-highlight: "customer": "Erik Lund"`, `guide-8-highlight: (Billed to:
Erik Lund, Uppsala) Tj` (both ≤ 60, printed by their own commands). `summary-vulnerability: The old API v1 is still
routed beside v2, and its invoice endpoints load any id without asking whose invoice it is.`; `summary-exploit: Anna, a
customer, reads Erik's invoice through api/v1 after v2 refuses her; Naive retired one v1 endpoint, and its pdf twin
still answers.`; `summary-fix: Fixed answers 410 Gone on every api/v1 path and serves invoices only through v2, which
checks that the invoice is the caller's.` The What introduces the API reference and says the Nordvik app 3.x is long
gone; the Why quotes the v1 routes and v2's `ownInvoice` line; the Fix step's diff is the mode file; the Recap links
`https://cwe.mitre.org/data/definitions/1059.html`, names CWE-285 in prose, and links the cheat sheet.

- [ ] **Step 1: Write the failing tests**
  - `portal-shadow-api.test.ts`: `invoicePdf` of a fixture row starts `%PDF-1.4`, ends `%%EOF`, every xref offset
    points at its `<n> 0 obj`, holds `(Billed to: Erik Lund, Uppsala) Tj`; `pdfString("a(b)\\c")` →
    `"a\\(b\\)\\\\c"`, `pdfString("Malmö")` → `"Malm?"`; `invoiceJson` keys in order and date format; each mode's
    `mountV1` on a recording router: vulnerable registers the two GET routes, naive registers the invoice route with
    `kit.gone` and the pdf route with a loader, fixed registers exactly one `all` on `["/api/v1", "/api/v1/*splat"]`
    with `kit.gone`.
  - `api-2023-shadow-api-version.test.ts` (Anna signed in per mode with `portalSignIn`; no state to reset): per mode,
    `developers` answers 200 with "API v2 replaces API v1" and `frame.js`; `api/v2/invoices` lists Anna's four;
    `api/v2/invoices/4` → 200 `"customer": "Anna Berg"`; `api/v2/invoices/1` → 404; signed out → 401 `sign in first`.
    Vulnerable: `api/v1/invoices/1` → 200 `"customer": "Erik Lund"`, `…/pdf` → 200 `application/pdf` holding the
    billed-to line. Naive: `api/v1/invoices/1` → 410, `…/pdf` → 200 Erik's; through `inAttacker`, fence 7 prints
    exactly `pdf`. Fixed: both → 410. Review Focus 4's paths and ids: JSON only, Fixed no invoice data on any v1 form,
    Naive only on the pdf (so `api/V1/invoices/1/pdf` → 200 on Naive, 410 on Fixed). Through `inAttacker`, fences 4 and
    8 print their highlight text.
  - `api-2023.spec.ts`: a row per mode for this lesson (the API reference in the Victim frame, no page scroll at
    1280×800 and 1920×950).
- [ ] **Step 2: Run** `node --test test/unit/portal-shadow-api.test.ts` → FAIL.
- [ ] **Step 3: Implement** the plumbing, the PDF writer, the three mode files with markers and `nosemgrep` lines,
  the registration, the wordlist, the lesson, the catalog entry and the unit-test updates.
- [ ] **Step 4: Run** `npm run check` → PASS (quotes, R1, stage keys). Under the lock: `docker compose --profile a06
  --profile a08 --profile a09 up -d --build --force-recreate --wait portal attacker`, then the stack file,
  `HIGHLIGHT_ONLY=API9-2023 node --test test/stack/guide-highlights.test.ts` and the browser spec → PASS.
- [ ] **Step 5: Commit** "API9:2023 shadow API version: the old API that still answers".

### Task 6: Docs, standards, screenshots and the whole suite

**Files:** `README.md` (three labs, the API lab's mapping in one table, the two lessons, the toggle's third option and
"Not in this lab", screenshots with captions: the home page with three labs, `/c/API1-2023` with origin notes, the
Messaging costs bill after the loop, the v1 answer in the terminal); `CHANGELOG.md` under Unreleased ("OWASP API
Security Top 10 lab: ten categories cross-listing 31 lessons, two new lessons", every other lab's listing on lessons
and the agenda, "Not in this lab"); `CLAUDE.md` (What this is: three labs, `listingsOf`, `data-places`, the grouping by
lab id; Status; Layout: the catalog file, the variant folders, `sms_phones`/`sms_sends`, `vendors/sms.ts` and
`api.fjordtext.example`, `SMS_URL`/`SMS_CLIENTS`, vendors `resetsWith` gaining portal, the lesson-quotes directories,
`resetSmsLesson`, `api-endpoints.txt`; an "API Security lab rules" paragraph: a subset by the rule "the attack is an
HTTP request whose handling is the flaw", one home per lesson, the provider's 500-message cap per mode, Fixed's limits
counted under the scope's lock); `SECURITY.md` (the vendor stand-in's third host and who may call it);
`docs/backlog.md` (the rulings below); `.claude-standards` (the new vulnerable files, the `trust proxy` line and their
Semgrep results); `docs/screenshots/*`.

- [ ] **Step 1:** `semgrep scan --config p/default --severity ERROR --error --metrics off` → no findings.
- [ ] **Step 2:** `npm run check` and `npm run test:containment`; then under the lock, no presenter tab open:
  `docker compose --profile a06 --profile a08 --profile a09 down && docker compose --profile a06 --profile a08 --profile a09 up -d --build --wait && npm run test:stack && npm run test:browser`
  → all PASS. Say the shared stack now runs this branch's images.
- [ ] **Step 3:** Retake the screenshots (1280 px, light) and update the grid.
- [ ] **Step 4:** Present both new lessons once on the stage at 1280×800 and 1920×950 (attack, fix slide, recap), then
  Naive and Fixed on the lesson page; plan a talk from the "API Security 2023" grouping and walk it with N, the
  presenter window open (its place line shows every code).
- [ ] **Step 5: Commit** "Document the OWASP API Security Top 10 lab".

---

## Self-review

- **Spec coverage.** Third `LABS` entry, ids, labels, icons, owasp.org links: Task 2. Cross-listing a subset, each
  lesson once, every id existing, the 2025 "every lesson mapped" test left specific to 2025: Task 2 (and the loader).
  Builder answer 3's mapping changes (`token-in-localstorage` and `unsigned-update` dropped, `fail-open-authorization`
  in API5): Global Constraints and Task 2's tests. Two new lessons with all lesson rules, `reset-before` where state
  stays: Tasks 4–5. "Every other lab": lesson lines, index places, talk rows and window labels, the third toggle option
  and "Not in this lab": Tasks 1–2. Answers 1 (SMS on `vendors`, `needs: vendors`, Messaging costs in the back office,
  per-mode capped counters, reset by `__reset` and the portal's Reset), 2 (Naive's forgotten pdf, Fixed's 410 on every
  v1 path, v2's single read new in the lesson's folder), 4 (the endpoint, limits and seeded numbers) and 5 (the new
  lessons only in the API lab, the widened label pattern): Tasks 1, 4, 5. Spike before content: Task 3. No new service,
  port, network or profile: Global Constraints, Task 4 Step 4. Docs: Task 6.
- **Placeholders.** One deliberate deferral: `guide-5-highlight`'s exact text is pinned by spike 5. The Demo loop texts
  are written out once and parameterised by mode, which is how the R1 counter sees them.
- **Type consistency.** `listingsOf`, `placeLabel({ places })`, `IndexEntry.places`, `groupingFrom`, `CATEGORY_ID`,
  `Lab.listedAs/groupingLabel` (Task 1) are what Tasks 2 and 6 use; `LAB_API_2023`, `OWASP_API_2023_CATEGORIES`
  (Task 2) are what Tasks 4–5 extend; `SmsPolicy`/`policy`, `SentLog`, `SmsProvider`, `sekOre`, `createSms` (Task 4);
  `MountV1`/`mountV1`, `V1Kit`, `invoicePdf`, `pdfString`, `invoiceJson` (Task 5).
- **Review Focus.** Each line has its test in the owning task (1–3: Task 4; 4: Task 5; 5: Tasks 1–2).
- **Proportion.** Signatures, exact values, fences and assertions; the only bodies are the mode files' few lines, which
  are the lessons' content.
- **Rulings the spec left open** (recorded in `docs/backlog.md` by Task 6): the lab id `owasp-api-top10-2023`; the
  index carries every other place in one `data-places` attribute (the `data-category-2025*` attributes and
  `category2025` fields go; the tests that read them are rewritten, the strings people see are unchanged); grouping
  values are lab ids with the legacy values mapped; the 2021 grouping now shows the two A10:2025 lessons under "Not in
  this lab" (builder answer 5); the SMS provider is "Fjordtext" at `api.fjordtext.example`, reached by literal address
  and `Host` like the shop's CDN (no new network alias), at 0.89 SEK a text; the vendors stand-in now also restarts
  with the portal's Reset; the code sign-in through the password form's `secret` field; the shadow API's discovery is the
  API reference (v1) and an ffuf wordlist (the pdf); the shadow lesson's CWE is CWE-1059 with CWE-285 in prose; both new
  lessons' severities (2 and 4).
