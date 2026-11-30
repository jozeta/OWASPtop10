import { expect, test } from "@playwright/test";
import { ORIGINS, demoFences, inAttacker, presenterApi, resetA02Portal, resetA02Shop } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

/**
 * One table for every A02 lesson: each lesson task adds its rows (Vulnerable, Naive and Fixed), played in
 * the Victim frame with the landing page and the no-scrolling check at 1280×800 and 1920×950, as
 * a03-injection.spec.ts does for A03. Empty until the first lesson lands.
 */
// cleartext-login: Erik signs in over the hotel Wi-Fi (the lesson's victim-bot fence, 0 to 2 by mode).
// Vulnerable: the attacker signs in with the sniffed password in the Victim pane. Naive: the sniffed cookie
// is stashed (the lesson's fence) and the attacker's page opens Erik's Overview. Fixed: the run is the
// legitimate flow and the pane's own sign-in works.
const CLEARTEXT = "A02/cleartext-transport/hotel-wifi.md";
const [CT_USER, CT_SECRET] = await demoFences(CLEARTEXT, "victim");
const CT_TERMINAL = await demoFences(CLEARTEXT);
const [MD5_USER, MD5_SECRET] = await demoFences("A02/password-storage/unsalted-md5.md", "victim");
const [SHA1_USER, SHA1_SECRET] = await demoFences("A02/password-storage/static-salt-sha1.md", "victim");
// ecb-prefs-cookie: the mode's own fences stash the forged cookie (Vulnerable: the splice, Naive: the flip,
// Fixed: the same flip), then Anna signs in in the pane and the attacker's page lands: the back office for
// Vulnerable and Naive (Naive's greeting is noise), the default preferences for Fixed.
const ECB = "A02/encryption-mode/ecb-cookie.md";
const [ECB_USER, ECB_SECRET] = await demoFences(ECB, "victim");
const [ECB_SPLIT, ECB_C1, ECB_JOIN, ECB_NAIVE, ECB_FIXED] = await demoFences(ECB);
const ECB_RUNS = { vulnerable: [ECB_SPLIT!, ECB_C1!, ECB_JOIN!], naive: [ECB_NAIVE!], fixed: [ECB_FIXED!] } as const;
const ECB_LANDS = {
  vulnerable: { path: "admin", shows: { selector: ".greeting", text: /^Hello, AAAAAAAAAA$/ } },
  naive: { path: "admin", shows: { selector: ".greeting", text: /^Hello, (?!A{16}$)/ } },
  fixed: { path: "preferences", shows: { selector: "h1", text: /^Hello, Anna Berg$/ } },
} as const;
// key-in-bundle: the mode's own attacker fence signs the grant first (it needs no Victim session), then Anna signs
// in in the pane once and the pane shows the script (Vulnerable: the key; Naive: the config API; Fixed: neither),
// then her Club page: Gold with 104 120 points, or her real Silver with 4 120 on Fixed. Victim links in page
// order: 0 sign-in; 1-2 Vulnerable's script and Club; 3-5 Naive's script, config and Club; 6-8 Fixed's.
const KEY_LESSON = "A02/key-management/key-in-bundle.md";
const [KEY_USER, KEY_SECRET] = await demoFences(KEY_LESSON, "victim");
const KEY_FENCES = await demoFences(KEY_LESSON);
const KEY_SIGN_IN = { fill: { customer: KEY_USER!, secret: KEY_SECRET! }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };
const KEY_CASES = {
  vulnerable: { run: 0, steps: [{ openLink: 1, plain: true, shows: { selector: "body", text: /"signingKey":"DEMO-CLUB-SIGNING-KEY-NOT-REAL"/ } }, { openLink: 2, shows: { selector: "main", text: /Gold[\s\S]*104 120 points/ } }], landing: { selector: "main", text: /Gold[\s\S]*104 120 points/ } },
  naive: { run: 1, steps: [{ openLink: 3, plain: true, shows: { selector: "body", text: /^const CLUB_CONFIG = \{\};/ } }, { openLink: 4, plain: true, shows: { selector: "body", text: /"signingKey":"DEMO-CLUB-SIGNING-KEY-NOT-REAL"/ } }, { openLink: 5, shows: { selector: "main", text: /Gold[\s\S]*104 120 points/ } }], landing: { selector: "main", text: /Gold[\s\S]*104 120 points/ } },
  fixed: { run: 2, steps: [{ openLink: 6, plain: true, shows: { selector: "body", text: /^const CLUB_CONFIG = \{\};/ } }, { openLink: 7, plain: true, shows: { selector: "body", text: /\S/ } }, { openLink: 8, shows: { selector: "main", text: /Silver[\s\S]*4 120 points/ } }], landing: { selector: "main", text: /Silver[\s\S]*4 120 points/ } },
} as const;
// jwt-alg-none: the portal's Try it console in the Victim pane. Anna gets her own token (decoded: HS256, anna.berg,
// customer), then the mode's own fence forges one for erik.lund and the attacker's page lands it in the console.
// Terminal and attacker-web fences in page order: 0 Vulnerable's none; 1 Naive's none, 2 Naive's None; 3 Fixed's None.
const JWT = "A02/jwt/alg-none.md";
const [JWT_USER, JWT_SECRET] = await demoFences(JWT, "victim");
const JWT_FENCES = await demoFences(JWT);
const JWT_ANNA: Step = { fill: { customer: JWT_USER!, secret: JWT_SECRET! }, submit: "#token-form button", shows: { selector: "#jwt-header", text: /"alg": "HS256"/ } };
const JWT_ANNA_CLAIMS: Step = { shows: { selector: "#jwt-claims", text: /"sub": "anna\.berg"[\s\S]*"role": "customer"/ } };
const jwtLand = (mode: string, fence: number, alg: string): Step => ({ openAttacker: fence, address: `${ORIGINS.portal}/v/jwt-alg-none/${mode}/api`, shows: { selector: "#jwt-header", text: new RegExp(`"alg": "${alg}"`) } });
const GET_INVOICES = { submit: "#get-invoices" };
const ERIKS = { selector: "#result", text: /NV-2021-0101[\s\S]*NV-2021-0144[\s\S]*NV-2021-0187|NV-2021-0187[\s\S]*NV-2021-0144[\s\S]*NV-2021-0101/ };
const ANNAS = { selector: "#result", text: /NV-2021-0102/ };
const REFUSED = { selector: "#result", text: /"error": "invalid token"/ };
const JWT_CASES: Array<{ name: string; mode: "vulnerable" | "naive" | "fixed"; run: number; steps: Step[]; landing: { selector: string; text: RegExp } }> = [
  { name: "vulnerable none reads Erik's invoices", mode: "vulnerable", run: 0, steps: [JWT_ANNA, JWT_ANNA_CLAIMS, jwtLand("vulnerable", 0, "none"), { ...GET_INVOICES, shows: ERIKS }], landing: ERIKS },
  { name: "naive none is refused", mode: "naive", run: 1, steps: [jwtLand("naive", 1, "none"), { ...GET_INVOICES, shows: REFUSED }, { shows: { selector: "#api-status", text: /^401 Unauthorized$/ } }], landing: REFUSED },
  { name: "naive None reads Erik's invoices", mode: "naive", run: 2, steps: [jwtLand("naive", 2, "None"), { ...GET_INVOICES, shows: ERIKS }], landing: ERIKS },
  { name: "fixed None is refused, then Anna's own token works", mode: "fixed", run: 3, steps: [jwtLand("fixed", 3, "None"), { ...GET_INVOICES, shows: REFUSED }, JWT_ANNA, { ...GET_INVOICES, shows: ANNAS }], landing: ANNAS },
];
// jwt-weak-secret: the same console. Each case replays the part's own terminal fences (Anna's token into $T, then the
// forged one stashed), and the attacker's page lands it. Terminal fences: 0-2 Vulnerable (token, John, sign), 3-6 Naive
// (token, old secret, John, new secret), 7-8 Fixed (token, sign); attacker-web fences 0 to 3 in the same order.
const WS = "A02/jwt/weak-secret.md";
const [WS_USER, WS_SECRET] = ["anna.berg", "midsommar-pole-7"]; // secret-scan:allow (the lesson has no victim fences: the pane sign-in is only checked here)
const WS_FENCES = await demoFences(WS);
const wsLand = (mode: string, fence: number): Step => ({ openAttacker: fence, address: `${ORIGINS.portal}/v/jwt-weak-secret/${mode}/api`, shows: { selector: "#jwt-header", text: /"alg": "(HS|ES)256"/ } });
const GET_CUSTOMERS = { submit: "#get-customers" };
const CUSTOMER_TABLE = { selector: "#result", text: /erik\.lund@nordvik\.example/ };
const ADMINS_ONLY = { selector: "#result", text: /"error": "admins only"/ };
const WS_CASES: Array<{ name: string; mode: "vulnerable" | "naive" | "fixed"; run: number[]; steps: Step[]; landing: { selector: string; text: RegExp } }> = [
  { name: "vulnerable admin token lists the customers", mode: "vulnerable", run: [0, 2], steps: [wsLand("vulnerable", 0), { shows: { selector: "#jwt-claims", text: /"sub": "anna\.berg"[\s\S]*"role": "admin"/ } }, { ...GET_CUSTOMERS, shows: CUSTOMER_TABLE }], landing: CUSTOMER_TABLE },
  { name: "naive nordvik2021 token is refused", mode: "naive", run: [3, 4], steps: [wsLand("naive", 1), { ...GET_CUSTOMERS, shows: REFUSED }], landing: REFUSED },
  { name: "naive tutorial secret lists the customers", mode: "naive", run: [3, 6], steps: [wsLand("naive", 2), { ...GET_CUSTOMERS, shows: CUSTOMER_TABLE }], landing: CUSTOMER_TABLE },
  { name: "fixed refuses the forged token, Anna's own works (signed in in the pane)", mode: "fixed", run: [7, 8], steps: [wsLand("fixed", 3), { ...GET_CUSTOMERS, shows: REFUSED }, { fill: { customer: WS_USER!, secret: WS_SECRET! }, submit: "#token-form button", shows: { selector: "#jwt-header", text: /"alg": "ES256"/ } }, { ...GET_INVOICES, shows: ANNAS }, { ...GET_CUSTOMERS, shows: ADMINS_ONLY }], landing: ADMINS_ONLY },
];
// random-share-link: Erik shares (the lesson's victim-bot fence, through the presenter), the mode's own fences find
// his token (Vulnerable: the prediction, Naive: the ffuf sweep) and stash it, and the attacker's page opens his
// shared invoice. Terminal fences: 0 shares, 1 prediction, 2 stash (Vulnerable); 3 shares, 4 sweep (Naive).
const RS = "A02/randomness/share-link.md";
const RS_FENCES = await demoFences(RS);
const ERIK_SHARED = { selector: "h1", text: /^Shared invoice NV-2021-0187 · Erik Lund$/ };
// token-in-localstorage: Anna signs in on the app page in the Victim frame (where does the app keep her token?),
// and Erik's bot opens the attacker's help link (the lesson's victim-bot fence, through the presenter); the mode's
// stash fence keeps what the script sent, and the attacker's page lands it in the Try it console.
// victim-bot fences: 0 Vulnerable; 1-2 Naive (localStorage, sessionStorage); 3 Fixed. Terminal fences: 0, 2, 3 stash.
const TL = "A02/client-storage/token-in-localstorage.md";
const TL_FENCES = await demoFences(TL);
const TL_STORE = { vulnerable: "local", naive: "session", fixed: "cookie" } as const;
const TL_BOT = { vulnerable: 0, naive: 2, fixed: 3 } as const;
const TL_STASH = { vulnerable: 0, naive: 2, fixed: 3 } as const;
const TL_OPEN = { vulnerable: 0, naive: 1, fixed: 2 } as const;
const TL_ANNA = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "#app-login button", shows: { selector: "h1", text: /^Your invoices$/ } }; // secret-scan:allow
const ERIK_IN = { selector: "h1", text: /Welcome back, Erik/ };
const CT_SIGN_IN = { fill: { customer: CT_USER!, secret: CT_SECRET! }, submit: "button[type=submit]", shows: ERIK_IN };
const CASES: Case[] = [
  { variant: "cleartext-login", target: "portal", mode: "vulnerable", steps: [{ runVictim: 0 }, CT_SIGN_IN], landing: ERIK_IN },
  { variant: "cleartext-login", target: "portal", mode: "fixed", steps: [{ runVictim: 2 }, CT_SIGN_IN], landing: ERIK_IN },
  ...(["vulnerable", "naive", "fixed"] as const).map((mode, i): Case => ({
    // md5-unsalted: the dump in the shop's own results table (the mode's own victim-link), then Erik's cracked
    // password in the pane (the shop's landing greets the username).
    variant: "md5-unsalted",
    target: "shop",
    mode,
    steps: [
      { openLink: [0, 2, 3][i]!, shows: { selector: "table", text: { vulnerable: /lager\.1\s*([0-9a-f]{32})[\s\S]*maja\.ek\s*\1/, naive: /[0-9a-f]{16}\$[0-9a-f]{32}/, fixed: /\$argon2id\$v=19\$m=19456,t=2,p=1\$/ }[mode] } },
      { openLink: 1, shows: { selector: "h1", text: /Sign in/i } },
      { fill: { customer: MD5_USER!, secret: MD5_SECRET! }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, erik\.lund/ } },
    ],
    landing: { selector: "h1", text: /Welcome back, erik\.lund/ },
  })),
  ...(["vulnerable", "naive", "fixed"] as const).map((mode, link): Case => {
    // sha1-static-salt: the dump in the shop's own results table (the mode's victim-link; link 0, 2, 3 of the
    // lesson, the sign-in page being link 1). Vulnerable ends on Erik's cracked password in the pane; Naive and
    // Fixed end on their dump, since John's result is on the attacker's terminal.
    const dump = { selector: "table", text: { vulnerable: /lager\.1\s*([0-9a-f]{40})[\s\S]*maja\.ek\s*\1/, naive: /pbkdf2_sha1\$1000\$nordvik\$[0-9a-f]{40}/, fixed: /\$argon2id\$v=19\$m=19456,t=2,p=1\$/ }[mode] };
    const erik = { selector: "h1", text: /Welcome back, erik\.lund/ };
    const at = [0, 2, 3][link]!;
    return {
      variant: "sha1-static-salt",
      target: "shop",
      mode,
      steps: mode === "vulnerable"
        ? [{ openLink: at, shows: dump }, { openLink: 1, shows: { selector: "h1", text: /Sign in/i } }, { fill: { customer: SHA1_USER!, secret: SHA1_SECRET! }, submit: "button[type=submit]", shows: erik }]
        : [{ openLink: at, shows: dump }],
      landing: mode === "vulnerable" ? erik : dump,
    };
  }),
];
test.beforeEach(resetA02Portal);
test.beforeEach(resetA02Shop);

test("the A02 case table is well formed", () => {
  const seen = new Set<string>();
  for (const c of CASES) {
    const key = `${c.variant}/${c.mode}/${c.landing.selector}`;
    expect(seen.has(key), key).toBe(false);
    seen.add(key);
  }
});

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} ${c.mode} lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
  for (const [i, mode] of (["vulnerable", "naive", "fixed"] as const).entries()) {
    test(`ecb-prefs-cookie ${mode}: the forged cookie lands where the lesson says at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      const stash = await inAttacker([...ECB_RUNS[mode]]);
      expect(stash.code, stash.stderr).toBe(0);
      const land = ECB_LANDS[mode];
      await play(page, {
        variant: "ecb-prefs-cookie",
        target: "portal",
        mode,
        steps: [
          { fill: { customer: ECB_USER!, secret: ECB_SECRET! }, submit: "button[type=submit]", shows: { selector: "h1", text: /^Hello, Anna Berg$/ } },
          { openAttacker: i, address: `${ORIGINS.portal}/v/ecb-prefs-cookie/${mode}/${land.path}`, shows: land.shows },
        ],
        landing: mode === "fixed" ? land.shows : { selector: ".people", text: /erik\.lund/ },
      });
    });
  }
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    test(`key-in-bundle ${mode}: the script, the config and Anna's Club page where the lesson says at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      const k = KEY_CASES[mode];
      const run = await inAttacker([KEY_FENCES[k.run]!]);
      expect(run.code, run.stdout + run.stderr).toBe(0);
      await play(page, { variant: "key-in-bundle", target: "shop", mode, steps: [KEY_SIGN_IN, ...k.steps], landing: k.landing });
      // Fixed's config link is a real 404 (no route), not a page that happens to say so.
      if (mode === "fixed") expect((await page.request.get(`${ORIGINS.shop}/v/key-in-bundle/fixed/api/club/config`)).status()).toBe(404);
    });
  }
  for (const c of JWT_CASES) {
    test(`jwt-alg-none ${c.name} at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      const run = await inAttacker([JWT_FENCES[c.run]!]);
      expect(run.code, run.stdout + run.stderr).toBe(0);
      await play(page, { variant: "jwt-alg-none", target: "portal", mode: c.mode, steps: c.steps, landing: c.landing });
    });
  }
  for (const c of WS_CASES) {
    test(`jwt-weak-secret ${c.name} at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      const run = await inAttacker(c.run.map((i) => WS_FENCES[i]!));
      expect(run.code, run.stdout + run.stderr).toBe(0);
      await play(page, { variant: "jwt-weak-secret", target: "portal", mode: c.mode, steps: c.steps, landing: c.landing });
    });
  }
  test(`random-share-link vulnerable: the predicted link opens Erik's shared invoice in the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await useLayout(page, layout.projector);
    // A fresh generator, as the lesson asks (Reset), so the first prediction is Erik's next link.
    const reset = await fetch(`${ORIGINS.presenter}/api/reset`, { method: "POST", headers: { origin: ORIGINS.presenter, "content-type": "application/json" }, body: JSON.stringify({ scope: { kind: "service", name: "portal" } }), signal: AbortSignal.timeout(180_000) });
    expect(reset.status, await reset.text()).toBe(200);
    const predict = await inAttacker([RS_FENCES[0]!, RS_FENCES[1]!, RS_FENCES[2]!]);
    expect(predict.code, predict.stdout + predict.stderr).toBe(0);
    const p = /Erik's next share link: share\/([0-9a-f]+)/.exec(predict.stdout)?.[1];
    expect(p, predict.stdout).toBeTruthy();
    const run = await presenterApi("/api/victim/run", { variant: "random-share-link", mode: "vulnerable", step: 2, index: 0 });
    expect(JSON.parse(run.text).ok, run.text).toBe(true);
    await play(page, { variant: "random-share-link", target: "portal", mode: "vulnerable", steps: [{ openAttacker: 0, address: `${ORIGINS.portal}/v/random-share-link/vulnerable/share/${p!}`, shows: ERIK_SHARED }], landing: ERIK_SHARED });
  });
  test(`random-share-link naive: the token ffuf finds opens Erik's shared invoice in the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await useLayout(page, layout.projector);
    const shares = await inAttacker([RS_FENCES[3]!]);
    expect(shares.stdout, shares.stderr).toMatch(/no state found/);
    const run = await presenterApi("/api/victim/run", { variant: "random-share-link", mode: "naive", step: 2, index: 1 });
    expect(JSON.parse(run.text).ok, run.text).toBe(true);
    const sweep = await inAttacker([RS_FENCES[4]!], 120_000);
    const k = /share\/([0-9a-f]{4}) for random-share-link\/naive/.exec(sweep.stdout)?.[1];
    expect(k, sweep.stdout + sweep.stderr).toBeTruthy();
    await play(page, { variant: "random-share-link", target: "portal", mode: "naive", steps: [{ openAttacker: 1, address: `${ORIGINS.portal}/v/random-share-link/naive/share/${k!}`, shows: ERIK_SHARED }], landing: ERIK_SHARED });
  });
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    test(`token-in-localstorage ${mode}: Anna's token is kept in ${TL_STORE[mode]} at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, { variant: "token-in-localstorage", target: "portal", mode, steps: [TL_ANNA, { shows: { selector: "#invoices", text: /NV-2021-0102/ } }], landing: { selector: "#invoices", text: /NV-2021-0102/ } });
      const frame = page.frames().find((f) => f.url().includes(`/v/token-in-localstorage/${mode}/app`))!;
      const key = `nordvik_token:token-in-localstorage/${mode}`;
      const kept = await frame.evaluate((k) => ({ local: localStorage.getItem(k), session: sessionStorage.getItem(k), cookie: document.cookie }), key);
      const holds = (v: string | null) => /^[\w-]+\.[\w-]+\.[\w-]+$/.test(v ?? "");
      expect([holds(kept.local), holds(kept.session)], `${mode}: localStorage, sessionStorage`).toEqual([mode === "vulnerable", mode === "naive"]);
      expect(kept.cookie, "the token cookie is HttpOnly in every mode: no script sees it").toBe("");
    });
    test(`token-in-localstorage ${mode}: what the XSS sent lands in the console at ${width}×${height}${layout.name}`, async ({ page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      const run = await presenterApi("/api/victim/run", { variant: "token-in-localstorage", mode, step: 2, index: TL_BOT[mode] });
      expect(JSON.parse(run.text).ok, run.text).toBe(true);
      const stash = await inAttacker([TL_FENCES[TL_STASH[mode]]!]);
      expect(stash.code, stash.stdout + stash.stderr).toBe(0);
      const land = { openAttacker: TL_OPEN[mode], address: `${ORIGINS.portal}/v/token-in-localstorage/${mode}/api` };
      const steps: Step[] =
        mode === "fixed"
          ? [{ ...land, shows: { selector: "#jwt-header", text: /^Not a JSON Web Token$/ } }, { ...GET_INVOICES, shows: REFUSED }, { shows: { selector: "#api-status", text: /^401 Unauthorized$/ } }]
          : [{ ...land, shows: { selector: "#jwt-claims", text: /"sub": "erik\.lund"/ } }, { ...GET_INVOICES, shows: ERIKS }];
      await play(page, { variant: "token-in-localstorage", target: "portal", mode, steps, landing: mode === "fixed" ? REFUSED : ERIKS });
    });
  }
  test(`token-in-localstorage fixed: with the app cookie in the same browser, the console with a stashed undefined still gets 401 at ${width}×${height}${layout.name}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await useLayout(page, layout.projector);
    const run = await presenterApi("/api/victim/run", { variant: "token-in-localstorage", mode: "fixed", step: 2, index: TL_BOT.fixed });
    expect(JSON.parse(run.text).ok, run.text).toBe(true);
    const stash = await inAttacker([TL_FENCES[TL_STASH.fixed]!]);
    expect(stash.code, stash.stdout + stash.stderr).toBe(0);
    const land = { openAttacker: TL_OPEN.fixed, address: `${ORIGINS.portal}/v/token-in-localstorage/fixed/api` };
    await play(page, { variant: "token-in-localstorage", target: "portal", mode: "fixed", steps: [TL_ANNA, { ...land, shows: { selector: "#jwt-header", text: /^Not a JSON Web Token$/ } }, { ...GET_INVOICES, shows: REFUSED }, { shows: { selector: "#api-status", text: /^401 Unauthorized$/ } }], landing: REFUSED });
  });
  test(`jwt-alg-none: the console says Not a JSON Web Token for a token that is not one at ${width}×${height}${layout.name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await useLayout(page, layout.projector);
    const shows = { selector: "#jwt-header", text: /^Not a JSON Web Token$/ };
    const notJson = `${Buffer.from("not json").toString("base64url")}.e30.`;
    await play(page, { variant: "jwt-alg-none", target: "portal", mode: "fixed", steps: [{ fill: { token: notJson }, shows }, { fill: { token: "only.two" }, shows }], landing: shows });
  });
  test(`cleartext-login naive: the sniffed cookie opens Erik's Overview in the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await useLayout(page, layout.projector);
    const run = await presenterApi("/api/victim/run", { variant: "cleartext-login", mode: "naive", step: 2, index: 1 });
    expect(JSON.parse(run.text).ok, run.text).toBe(true);
    const stash = await inAttacker([CT_TERMINAL[2]!]);
    expect(stash.code, stash.stderr).toBe(0);
    await play(page, {
      variant: "cleartext-login",
      target: "portal",
      mode: "naive",
      steps: [{ openAttacker: 0, address: `${ORIGINS.portal}/v/cleartext-login/naive/overview`, shows: ERIK_IN }],
      landing: ERIK_IN,
    });
  });
}
