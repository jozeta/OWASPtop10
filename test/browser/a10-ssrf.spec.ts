import { expect, test } from "@playwright/test";
import { demoFences, resetA10 } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A10 case table: one row per lesson mode, added by each variant task (Anna signs in with the lesson's
// `victim` fences, submits its first URL fence and the landing page is asserted, at 1280×800 and 1920×950).
// The portal's pages (preview card, logo, webhook answer, import thanks) are the same in every lesson.
const CASES: TerminalCase[] = [];

/** A lesson's victim fences with the sign-in only once: Naive and Fixed repeat Anna's sign-in (each mode has its own). */
const signInOnce = (f: string[]): string[] => [f[0]!, f[1]!, ...f.slice(2).filter((x) => x !== f[0] && x !== f[1])];

// ssrf-link-preview: Anna signs in, pastes the lesson's link into a message and the preview card (or the
// refusal) is the real portal page. Vulnerable previews Nordvik Ops, Naive refuses .internal and previews it
// through the trailing dot, Fixed refuses both and previews the Fjallgear thread.
const PREVIEW = signInOnce(await demoFences("A10/internal-services/link-preview.md", "victim"));
const [PREVIEW_USER, PREVIEW_SECRET, OPS, OPS_CUSTOMERS, , OPS_DOT, , THREAD] = PREVIEW;
const MESSAGES = { selector: "h1", text: /Message customer service/ };
const previewCase = (mode: "vulnerable" | "naive" | "fixed", name: string, link: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-link-preview",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: PREVIEW_USER!, secret: PREVIEW_SECRET! }, submit: "button[type=submit]", shows: MESSAGES },
    { fill: { message: "Hello", link }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const OPS_CARD = { selector: ".link-card h2", text: /^Nordvik Ops$/ };
const FIXED_REFUSAL = { selector: "p.alert", text: /^We show previews for links to www\.fjallgear\.example and www\.ledgerly\.example\.$/ };
CASES.push(
  previewCase("vulnerable", "console", OPS!, OPS_CARD),
  // The card's second line is Ops's description: the deploy token is the first thing under the title.
  previewCase("vulnerable", "token line", OPS!, { selector: ".link-card h2 + p", text: /^Deploy token DEMO-DEPLOY-TOKEN-NOT-REAL · 5 customers · 3 open cases$/ }),
  previewCase("vulnerable", "customers", OPS_CUSTOMERS!, { selector: ".link-card", text: /erik\.lund@nordvik\.example/ }),
  previewCase("naive", "refused", OPS!, { selector: "p.alert", text: /^We do not preview internal addresses\.$/ }),
  previewCase("naive", "trailing dot", OPS_DOT!, OPS_CARD),
  previewCase("fixed", "console", OPS!, FIXED_REFUSAL),
  previewCase("fixed", "trailing dot", OPS_DOT!, FIXED_REFUSAL),
  previewCase("fixed", "allowed thread", THREAD!, { selector: ".link-card h2", text: /^Which winter boots for Abisko\?/ }),
);

// ssrf-cloud-metadata: Anna signs in, imports the lesson's address on the Company logo page and the real
// page answers: the role name and the keys in the not-an-image box (Vulnerable, and Naive through
// instance-data), the refusals, and the saved Ledgerly logo.
const META = signInOnce(await demoFences("A10/cloud-metadata/logo-import.md", "victim"));
const [META_USER, META_SECRET, ROLES, CREDS, , META_NAME, , LEDGERLY] = META;
const LOGO_PAGE = { selector: "h1", text: /Company logo/ };
const logoCase = (mode: "vulnerable" | "naive" | "fixed", name: string, logo: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-cloud-metadata",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: META_USER!, secret: META_SECRET! }, submit: "button[type=submit]", shows: LOGO_PAGE },
    { fill: { logo }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const NOT_IMAGE = (text: RegExp) => ({ selector: ".alert", text });
const LOGO_REFUSAL = { selector: "p.alert", text: /^We import logos from www\.fjallgear\.example and www\.ledgerly\.example\.$/ };
CASES.push(
  logoCase("vulnerable", "role name", ROLES!, NOT_IMAGE(/That link is not an image \(text\/plain, \d+ bytes\)\.[\s\S]*nordvik-fetch-worker/)),
  logoCase("vulnerable", "credentials", CREDS!, NOT_IMAGE(/DEMO-ACCESS-KEY-NOT-REAL/)),
  logoCase("naive", "refused", CREDS!, { selector: "p.alert", text: /^That address is not allowed\.$/ }),
  logoCase("naive", "instance-data", META_NAME!, NOT_IMAGE(/DEMO-ACCESS-KEY-NOT-REAL/)),
  logoCase("fixed", "role name", ROLES!, LOGO_REFUSAL),
  logoCase("fixed", "instance-data", META_NAME!, LOGO_REFUSAL),
  logoCase("fixed", "ledgerly logo", LEDGERLY!, { selector: "p.notice", text: /^Logo saved\.$/ }),
);

// ssrf-port-scan: Anna signs in, sends the lesson's endpoint as a test event and the real page answers:
// the status and address (or curl's error) on Vulnerable, one failure text on Naive, the one refusal on
// Fixed, and the delivery to the registered Ledgerly hook.
const SCAN = signInOnce(await demoFences("A10/port-scanning/webhook-test.md", "victim"));
const [SCAN_USER, SCAN_SECRET, SCAN_OPS, SCAN_CLOSED, , SCAN_REDIS] = SCAN;
// The registered hook is no longer in the lesson (Fixed shows its one refusal); the page still delivers to it.
const SCAN_HOOK = "http://hooks.ledgerly.example/nordvik";
const WEBHOOK_PAGE = { selector: "h1", text: /Send a test event/ };
const scanCase = (mode: "vulnerable" | "naive" | "fixed", name: string, endpoint: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-port-scan",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: SCAN_USER!, secret: SCAN_SECRET! }, submit: "button[type=submit]", shows: WEBHOOK_PAGE },
    { fill: { endpoint }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
CASES.push(
  scanCase("vulnerable", "ops", SCAN_OPS!, { selector: "p.notice", text: /^Delivered: HTTP 404 from 10\.69\.0\.20 port 80 in \d+ ms$/ }),
  scanCase("vulnerable", "closed port", SCAN_CLOSED!, { selector: "p.alert", text: /^Could not deliver: \(7\) Failed to connect to 10\.69\.0\.20 port 81 after \d+ ms/ }),
  scanCase("vulnerable", "redis", SCAN_REDIS!, { selector: "p.alert", text: /^Could not deliver: \(52\) Empty reply from server$/ }),
  scanCase("naive", "delivered", SCAN_OPS!, { selector: "p.notice", text: /^Test event delivered \(HTTP 404\)\.$/ }),
  scanCase("naive", "closed port", SCAN_CLOSED!, { selector: "p.alert", text: /^Could not deliver: We could not deliver the test event\.$/ }),
  scanCase("fixed", "refused", SCAN_OPS!, { selector: "p.alert", text: /^Webhooks can only go to a registered integration \(hooks\.ledgerly\.example\)\.$/ }),
  scanCase("fixed", "registered hook", SCAN_HOOK!, { selector: "p.notice", text: /^Test event delivered \(HTTP 200\)\.$/ }),
);

// ssrf-blind-callback: Anna signs in and imports the lesson's link on Import invoice; the real page answers
// "Thanks" on Vulnerable and on Naive's user@host link, and the refusals on Naive's plain link and on Fixed.
const BLIND = signInOnce(await demoFences("A10/blind-ssrf/invoice-import.md", "victim"));
const [BLIND_USER, BLIND_SECRET, BLIND_VULN, BLIND_NAIVE, BLIND_NAIVE_AT, BLIND_FIXED_AT, BLIND_LEDGERLY] = BLIND;
// Fixed's plain link is no longer in the lesson (it shows the @ link); the page still refuses it.
const BLIND_FIXED = "http://198.51.100.20:8000/oob/fixed/NV-2026-0042.pdf";
const IMPORT_PAGE = { selector: "h1", text: /Import a supplier invoice/ };
const importCase = (mode: "vulnerable" | "naive" | "fixed", name: string, source: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-blind-callback",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: BLIND_USER!, secret: BLIND_SECRET! }, submit: "button[type=submit]", shows: IMPORT_PAGE },
    { fill: { source }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const THANKS = { selector: "p.notice", text: /^Thanks\. We will import the invoice in a few minutes\.$/ };
const FIXED_IMPORT_REFUSAL = { selector: "p.alert", text: /^We import invoices only from invoices\.ledgerly\.example\.$/ };
CASES.push(
  importCase("vulnerable", "collector", BLIND_VULN!, THANKS),
  importCase("naive", "plain link", BLIND_NAIVE!, { selector: "p.alert", text: /^We import invoices from Ledgerly only\.$/ }),
  importCase("naive", "user@host", BLIND_NAIVE_AT!, THANKS),
  importCase("fixed", "plain link", BLIND_FIXED!, FIXED_IMPORT_REFUSAL),
  importCase("fixed", "user@host", BLIND_FIXED_AT!, FIXED_IMPORT_REFUSAL),
  importCase("fixed", "ledgerly", BLIND_LEDGERLY!, THANKS),
);

// The proof of the blind lesson: the lesson's attacker-web `loot/oob` (the n-th in page order is mode n's) opens
// the collector's callbacks page in the Victim pane, with the worker's row and the key marked; Fixed's is empty.
const CALLBACKS = (mode: "vulnerable" | "naive" | "fixed") => ({ selector: "h1", text: new RegExp(`^Callbacks · ${mode}$`) });
const KEY_ROW = { selector: "tbody tr:first-child mark", text: /^Bearer DEMO-LEDGERLY-API-KEY-NOT-REAL$/ }; // secret-scan:allow
const callbacksCase = (mode: "vulnerable" | "naive" | "fixed", n: number, source: string, page: { selector: string; text: RegExp }): TerminalCase => ({
  ...importCase(mode, "callbacks page", source, mode === "fixed" ? FIXED_IMPORT_REFUSAL : THANKS),
  steps: [
    ...importCase(mode, "", source, mode === "fixed" ? FIXED_IMPORT_REFUSAL : THANKS).steps,
    { openAttacker: n, shows: CALLBACKS(mode) },
    { shows: page },
  ],
  landing: page,
});
CASES.push(
  callbacksCase("vulnerable", 0, BLIND_VULN!, KEY_ROW),
  callbacksCase("naive", 1, BLIND_NAIVE_AT!, KEY_ROW),
  callbacksCase("fixed", 2, BLIND_FIXED_AT!, { selector: "body", text: /No callbacks for fixed yet\./ }),
);

// ssrf-ip-encoding: Anna signs in and pastes the lesson's link into a message; the card shows the worker's
// own status page (its name and the Ledgerly key) on Vulnerable and, through the decimal address, on Naive;
// Naive refuses the dotted address and Fixed refuses the decimal one.
const ENC = signInOnce(await demoFences("A10/filter-bypass/ip-encoding.md", "victim"));
const [ENC_USER, ENC_SECRET, ENC_DIRECT, ENC_NAIVE_DIRECT, ENC_DECIMAL, ENC_FIXED_DECIMAL, ENC_THREAD] = ENC;
// Hex and octal are one line of prose in the lesson now; the page still shows the status card for both.
const ENC_HEX = "http://0x7f000001:4001/internal/status";
const ENC_OCTAL = "http://0177.0.0.1:4001/internal/status";
const encodingCase = (mode: "vulnerable" | "naive" | "fixed", name: string, link: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-ip-encoding",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: ENC_USER!, secret: ENC_SECRET! }, submit: "button[type=submit]", shows: MESSAGES },
    { fill: { message: "Hello", link }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const STATUS_CARD = { selector: ".link-card p.small", text: /^Nordvik fetch worker/ };
CASES.push(
  { ...encodingCase("vulnerable", "status page", ENC_DIRECT!, STATUS_CARD), trace: [/^fetch worker → 127\.0\.0\.1:4001 \(the worker itself\): curl GET http:\/\/127\.0\.0\.1:4001\/internal\/status → 200/] },
  encodingCase("naive", "refused", ENC_NAIVE_DIRECT!, { selector: "p.alert", text: /^We do not preview internal addresses\.$/ }),
  encodingCase("naive", "decimal", ENC_DECIMAL!, STATUS_CARD),
  encodingCase("naive", "hex", ENC_HEX!, STATUS_CARD),
  encodingCase("naive", "octal", ENC_OCTAL!, STATUS_CARD),
  encodingCase("fixed", "decimal", ENC_FIXED_DECIMAL!, FIXED_REFUSAL),
  encodingCase("fixed", "allowed thread", ENC_THREAD!, { selector: ".link-card h2", text: /^Which winter boots for Abisko\?/ }),
);

// ssrf-redirect: Anna pastes the metadata link, then the forum's redirector with the same address after url=.
// The card shows the access keys on Vulnerable and, through the redirect, on Naive; Naive refuses the direct
// link; Fixed refuses the redirect with its own text and still previews a redirect to an allowed site.
const REDIR = signInOnce(await demoFences("A10/filter-bypass/open-redirect.md", "victim"));
const [REDIR_USER, REDIR_SECRET, REDIR_VULN, REDIR_NAIVE_DIRECT, REDIR_NAIVE_OUT, REDIR_FIXED_OUT, REDIR_FIXED_LEDGERLY] = REDIR;
const redirectCase = (mode: "vulnerable" | "naive" | "fixed", name: string, link: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-redirect",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: REDIR_USER!, secret: REDIR_SECRET! }, submit: "button[type=submit]", shows: MESSAGES },
    { fill: { message: "Hello", link }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
const KEYS_CARD = { selector: ".link-card p.small", text: /DEMO-ACCESS-KEY-NOT-REAL/ };
CASES.push(
  redirectCase("vulnerable", "keys", REDIR_VULN!, KEYS_CARD),
  redirectCase("naive", "direct", REDIR_NAIVE_DIRECT!, { selector: "p.alert", text: /^That address is not on the public internet\.$/ }),
  { ...redirectCase("naive", "through the redirect", REDIR_NAIVE_OUT!, KEYS_CARD), trace: [/ → 1 redirect → http:\/\/169\.254\.169\.254\/latest\/meta-data\/iam\/security-credentials\/nordvik-fetch-worker → 200 /] },
  { ...redirectCase("fixed", "through the redirect", REDIR_FIXED_OUT!, { selector: "p.alert", text: /^That link redirects to an address we do not preview\.$/ }), trace: [/^fixed: hop 2 Location http:\/\/169\.254\.169\.254\/latest\/meta-data\/iam\/security-credentials\/nordvik-fetch-worker → refused/] },
  redirectCase("fixed", "allowed hop", REDIR_FIXED_LEDGERLY!, { selector: ".link-card h2", text: /^Ledgerly/ }),
);

// ssrf-file-read: Anna signs in and imports a file: link on the Company logo page; the real page shows the
// worker's account list or environment (Vulnerable, and Naive through "#.png"), the extension refusal,
// the allowlist refusal and the saved Fjallgear logo.
const FILE = signInOnce(await demoFences("A10/local-files/file-scheme.md", "victim"));
const [FILE_USER, FILE_SECRET, FILE_PASSWD, FILE_ENVIRON, , FILE_ENVIRON_PNG, , FILE_LOGO] = FILE;
// The upper-case scheme is prose in the lesson now; the page still refuses it.
const FILE_UPPER = "FILE:///etc/passwd";
const fileCase = (mode: "vulnerable" | "naive" | "fixed", name: string, logo: string, shows: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-file-read",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: FILE_USER!, secret: FILE_SECRET! }, submit: "button[type=submit]", shows: LOGO_PAGE },
    { fill: { logo }, submit: "button[type=submit]", shows },
  ],
  landing: shows,
});
CASES.push(
  fileCase("vulnerable", "passwd", FILE_PASSWD!, NOT_IMAGE(/root:x:0:0:root/)),
  fileCase("vulnerable", "environ", FILE_ENVIRON!, NOT_IMAGE(/LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL/)),
  fileCase("naive", "refused", FILE_ENVIRON!, { selector: "p.alert", text: /^Logos must be PNG, JPEG or GIF files\.$/ }),
  fileCase("naive", "fragment", FILE_ENVIRON_PNG!, NOT_IMAGE(/LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL/)),
  fileCase("fixed", "upper case", FILE_UPPER!, LOGO_REFUSAL),
  fileCase("fixed", "fragment", FILE_ENVIRON_PNG!, LOGO_REFUSAL),
  fileCase("fixed", "fjallgear logo", FILE_LOGO!, { selector: "p.notice", text: /^Logo saved\.$/ }),
);

// ssrf-gopher-redis: Anna signs in and sends the lesson's gopher:// endpoints as test events; the real page
// shows Redis's reply, and the portal's own sign-in page then shows (or, on Fixed, does not get) the notice.
const GOPHER = signInOnce(await demoFences("A10/protocol-smuggling/gopher-redis.md", "victim"));
const [GOPHER_USER, GOPHER_SECRET, GOPHER_GET, GOPHER_SET, GOPHER_NAIVE_GET, GOPHER_NAIVE_UPPER, GOPHER_NAIVE_SET, GOPHER_FIXED_SET] = GOPHER;
// SCAN and the registered hook left the lesson's live path (SCAN is named in prose); the page still answers both.
const GOPHER_SCAN = "gopher://cache.nordvik.internal:6379/_SCAN%200%20COUNT%20100%0D%0AQUIT%0D%0A";
const GOPHER_HOOK = "http://hooks.ledgerly.example/nordvik";
const GOPHER_MARKUP = "gopher://cache.nordvik.internal:6379/_SET%20notice%3Assrf-gopher-redis%2Fvulnerable%20%22%3Cb%3Ebold%3C%2Fb%3E%22%0D%0AQUIT%0D%0A";
const gopherCase = (mode: "vulnerable" | "naive" | "fixed", name: string, endpoint: string, shows: { selector: string; text: RegExp }, then?: { selector: string; text: RegExp }): TerminalCase => ({
  variant: "ssrf-gopher-redis",
  target: "portal",
  mode,
  name,
  steps: [
    { fill: { customer: GOPHER_USER!, secret: GOPHER_SECRET! }, submit: "button[type=submit]", shows: WEBHOOK_PAGE },
    { fill: { endpoint }, submit: "button[type=submit]", shows },
    ...(then ? [{ goto: "login", shows: then }] : []),
  ],
  landing: then ?? shows,
});
const SERVICE_NOTICE = { selector: "aside.service-notice", text: /Nordvik has a new bank account\. Pay invoices to SE00 0000 0000 0000 0000 0000\./ };
const OTHER_PROTOCOL = { selector: "p.notice", text: /^Delivered: answered without an HTTP status, from 10\.69\.0\.21 port 6379 in \d+ ms$/ };
const GOPHER_REFUSED = { selector: "p.alert", text: /^Webhooks can only go to a registered integration \(hooks\.ledgerly\.example\)\.$/ };
CASES.push(
  gopherCase("vulnerable", "scan", GOPHER_SCAN!, OTHER_PROTOCOL),
  gopherCase("vulnerable", "token", GOPHER_GET!, { selector: "pre.body", text: /DEMO-DEPLOY-TOKEN-NOT-REAL/ }),
  gopherCase("vulnerable", "notice", GOPHER_SET!, OTHER_PROTOCOL, SERVICE_NOTICE),
  // textContent holds the literal tags only if the page escaped them.
  gopherCase("vulnerable", "notice is escaped", GOPHER_MARKUP, OTHER_PROTOCOL, { selector: "aside.service-notice", text: /<b>bold<\/b>/ }),
  gopherCase("naive", "refused", GOPHER_NAIVE_GET!, { selector: "p.alert", text: /^Webhooks must use http or https\.$/ }),
  gopherCase("naive", "capitals", GOPHER_NAIVE_UPPER!, { selector: "pre.body", text: /DEMO-DEPLOY-TOKEN-NOT-REAL/ }),
  gopherCase("naive", "notice", GOPHER_NAIVE_SET!, OTHER_PROTOCOL, SERVICE_NOTICE),
  gopherCase("fixed", "refused", GOPHER_GET!, GOPHER_REFUSED),
  gopherCase("fixed", "capitals", GOPHER_FIXED_SET!, GOPHER_REFUSED),
  // The lesson ends Fixed on the plain sign-in page: no service notice.
  { ...gopherCase("fixed", "plain sign-in page", GOPHER_FIXED_SET!, GOPHER_REFUSED, { selector: "h1", text: /^Sign in to the customer portal$/ }), absent: ["aside.service-notice"] },
  gopherCase("fixed", "registered hook", GOPHER_HOOK!, { selector: "p.notice", text: /^Test event delivered \(HTTP 200\)\.$/ }),
);

/** What the lesson says the not-an-image box shows, by `mode/name`: the text has to be visible inside the scrolling area, not scrolled out of it. */
const SHOWN_IN_BOX: Record<string, string> = {
  "vulnerable/passwd": "root:x:0:0:root",
  "vulnerable/environ": "LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "naive/fragment": "LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "vulnerable/credentials": "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
  "naive/instance-data": "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
};

/** What the lesson says the card shows, by `mode/name`: it must be readable, not clipped away. */
const SHOWN_IN_SNIPPET: Record<string, string> = {
  "vulnerable/console": "DEMO-DEPLOY-TOKEN-NOT-REAL", // secret-scan:allow
  "naive/trailing dot": "DEMO-DEPLOY-TOKEN-NOT-REAL", // secret-scan:allow
  "vulnerable/customers": "erik.lund@nordvik.example",
  "vulnerable/status page": "DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "naive/decimal": "DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "naive/hex": "DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "naive/octal": "DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  "vulnerable/keys": "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
  "naive/through the redirect": "DEMO-ACCESS-KEY-NOT-REAL", // secret-scan:allow
};

/** Cases whose saved logo must be on the page as an image that loaded (the `img` points at account/logo/image). */
/** Cases whose not-an-image box shows its whole text with no scrollbar (the credentials JSON, all of it). */
const WHOLE_BOX = new Set(["ssrf-cloud-metadata/vulnerable/credentials", "ssrf-cloud-metadata/naive/instance-data"]);

const SAVED_LOGO = new Set(["ssrf-cloud-metadata/fixed/ledgerly logo", "ssrf-file-read/fixed/fjallgear logo"]);

// Stored logos, notices and the partner's logs are per mode (R11), but never rely on test order.
test.beforeEach(resetA10);
test.afterAll(resetA10);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
      const boxed = SHOWN_IN_BOX[`${c.mode}/${c.name}`];
      if (boxed) {
        const box = page.frameLocator("iframe[data-victim]").locator(".alert pre.body");
        await expect(box).toContainText(boxed);
        const visible = await box.evaluate((pre, text) => {
          const node = [...pre.childNodes].find((n) => n.nodeType === 3 && (n.textContent ?? "").includes(text));
          if (!node) return false;
          const at = (node.textContent ?? "").indexOf(text);
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + text.length);
          const [r, area] = [range.getBoundingClientRect(), pre.getBoundingClientRect()];
          return r.width > 0 && r.top >= area.top - 1 && r.bottom <= area.bottom + 1 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
        }, boxed);
        expect(visible, `${boxed} is visible inside the not-an-image box`).toBe(true);
      }
      if (WHOLE_BOX.has(`${c.variant}/${c.mode}/${c.name}`)) {
        // The split pane is about 240 px tall at 1280×800, so the box gives what is left there; with the Victim
        // pane alone (as on the guided stage) it has room for its twelve lines, and the JSON shows whole.
        await page.getByRole("button", { name: "Victim only" }).click();
        const box = page.frameLocator("iframe[data-victim]").locator(".alert pre.body.tall");
        await expect(box).toContainText("DEMO-SESSION-TOKEN-NOT-REAL"); // secret-scan:allow
        await expect.poll(() => box.evaluate((pre) => pre.scrollHeight - pre.clientHeight), { message: "the whole credentials JSON shows, no scrollbar" }).toBeLessThanOrEqual(0);
        expect(await page.frameLocator("iframe[data-victim]").locator("html").evaluate((el) => el.scrollHeight - el.clientHeight), "the page fits").toBeLessThanOrEqual(0);
      }
      if (SAVED_LOGO.has(`${c.variant}/${c.mode}/${c.name}`)) {
        const logo = page.frameLocator("iframe[data-victim]").locator("img.logo");
        await expect(logo).toHaveAttribute("src", /\/account\/logo\/image$/);
        await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { message: "the saved logo loads" }).toBeGreaterThan(0);
      }
      const needle = SHOWN_IN_SNIPPET[`${c.mode}/${c.name}`];
      if (needle) {
        // The snippet wraps within a six-line clamp: the text has to be in the page and inside the visible part of the paragraph.
        const snippet = page.frameLocator("iframe[data-victim]").locator(".link-card p.small");
        await expect(snippet).toContainText(needle);
        const visible = await snippet.evaluate((p, text) => {
          const node = [...p.childNodes].find((n) => n.nodeType === 3 && (n.textContent ?? "").includes(text));
          if (!node) return false;
          const at = (node.textContent ?? "").indexOf(text);
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + text.length);
          const [box, area] = [range.getBoundingClientRect(), p.getBoundingClientRect()];
          return box.width > 0 && box.top >= area.top - 1 && box.bottom <= area.bottom + 1;
        }, needle);
        expect(visible, `${needle} is visible inside the clamped snippet`).toBe(true);
      }
    });
  }
}

const A10_IDS = ["ssrf-link-preview", "ssrf-cloud-metadata", "ssrf-port-scan", "ssrf-blind-callback", "ssrf-ip-encoding", "ssrf-redirect", "ssrf-file-read", "ssrf-gopher-redis"];
for (const id of A10_IDS) {
  test(`${id}: What opens with its network diagram, at most 416 px tall in projector mode, with the prose after it on an 800 px screen`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/v/${id}?step=1`);
    const img = page.locator(`img.lesson-diagram[src="/img/diagrams/a10-${id}.svg"]`);
    await expect(img).toHaveCount(1);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { message: "the diagram loads" }).toBeGreaterThan(0);
    expect((await img.getAttribute("alt"))?.length ?? 0, "real alt text").toBeGreaterThan(60);
    const box = (await img.boundingBox())!;
    expect(box.height, "at most 52vh").toBeLessThanOrEqual(416.5);
    const prose = img.locator("xpath=following::p[1]");
    const p = (await prose.boundingBox())!;
    expect(p.y, "the first paragraph after the diagram starts on screen").toBeLessThan(800);
  });
}

test("the A10 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
