import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, clearCollector, demoFence, demoFences, inAttacker, resetA05Portal } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Shows, Step, TerminalCase } from "./victim-cases.ts";

// The A05 case table: one row per lesson mode, added by each lesson task (Tasks 4 to 11). A row plays the
// lesson's victim, victim-link and attacker-web steps in the Victim frame, checks the landing text, and that no
// page needs scrolling at 1280×800 and 1920×950. Attacker pages are the real collector pages (Task 1's spike:
// Chromium's Local Network Access blocks fetches from pages a Playwright route fulfils).
// default-credentials: the Victim pane is the attacker's own browser on the office network. Vulnerable reads the
// vendor's guide and signs in beside it with the factory admin account, then opens HR's payslips; Naive's admin
// sign-in is refused, the technician's service account opens the same job; Fixed refuses both.
const FJORDPRINT = "A05/default-credentials/print-server.md";
const [FP_ADMIN, FP_ADMIN_SECRET, , , FP_SERVICE, FP_SERVICE_SECRET] = await demoFences(FJORDPRINT, "victim");
const [FP_GUIDE, FP_PAYSLIPS] = await demoFences(FJORDPRINT, "victim-link");
const fpSignIn = (account: string, secret: string, shows: Shows): Step => ({ fill: { account, secret }, submit: "button[type=submit]", shows });
const FP_REFUSED = { selector: "p.alert", text: /Wrong account name or password\./ };
const FP_PAYSLIP: Step = { goto: FP_PAYSLIPS!, shows: { selector: ".fp-paper", text: /Ingrid Sandberg · Chief executive officer · 98 500 SEK/ } };
const fpQueue = (who: RegExp): Shows => ({ selector: ".fp-who", text: who });

// verbose-errors: the Victim pane is the attacker's own browser, signed in as Anna. Vulnerable's bad date opens the
// development error page with the reporting database's URL, and psql reads every customer's open invoices; Naive's
// page is generic, its results page links the JSON API, whose error still has the settings; Fixed answers both
// generically.
const VERBOSE = "A05/error-handling/debug-error-page.md";
const [VE_USER, VE_SECRET] = await demoFences(VERBOSE, "victim");
const [VE_BAD, , VE_GOOD, VE_API] = await demoFences(VERBOSE, "victim-link");
const [VE_PSQL] = await demoFences(VERBOSE, "attacker-terminal");
const VE_SIGN_IN: Step = { fill: { customer: VE_USER!, secret: VE_SECRET! }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };
const VE_GENERIC: Shows = { selector: "main", text: /Something went wrong[\s\S]*Reference: [0-9a-f]{8}/ };
const VE_REFERENCE = /error: reference [0-9a-f]{8}, details in the server log/;
const VE_SHOWN = /error page: detailed, settings shown/;
const VE_LOOT = { run: [VE_PSQL!], prints: /erik\.lund@nordvik\.example[\s\S]*NV-2021-0187/ };
const VE_REPORTS_URL = "postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres:5432/nordvik"; // secret-scan:allow
const VE_GENERIC_JSON = /\{"error":"Something went wrong","reference":"[0-9a-f]{8}"\}/;

// debug-switch-user: the Victim pane is the attacker's own browser, signed in as Anna. Vulnerable's pages carry the
// developer toolbar's strip, the profiler names switch user, and Anna's switch lands in the back office; Naive's
// profiler's address is the shop's plain 404 but the switch still lands; Fixed has no switching (the parameter means
// nothing: Anna's own account).
const SWITCH = "A05/debug-features/switch-user.md";
const [SU_USER, SU_SECRET] = await demoFences(SWITCH, "victim");
const [SU_DEBUG, SU_SWITCH] = await demoFences(SWITCH, "victim-link");
const SU_SIGN_IN = (strip: boolean): Step => ({
  fill: { customer: SU_USER!, secret: SU_SECRET! },
  submit: "button[type=submit]",
  shows: strip ? { selector: "body", text: /Welcome back, anna\.berg[\s\S]*Dev toolbar · 200 · \d+ ms · Switch user: on · Profiler/ } : { selector: "h1", text: /Welcome back, anna\.berg/ },
});
const suAdmin = (mode: string): Step => ({ goto: SU_SWITCH!, address: `${ORIGINS.shop}/v/debug-switch-user/${mode}/admin`, shows: { selector: ".greeting", text: /Welcome back, admin/ } });
const SU_ADMIN_LANDING: Shows = { selector: ".greeting", text: /Welcome back, admin/ };
const SU_ALLOWED = /switch user: anna\.berg → admin \(allowed: any signed-in user\)/;

// exposed-git: the Victim pane is the attacker's own browser on the office network. Vulnerable's .git/ is Apache's
// own listing (no frame.js: the presenter's address bar keeps the link it opened), and the password from the history
// opens Handbook admin with HR's salary draft; Naive's .git/ is the intranet's 404, and the backup archive's history
// gives the same password; Fixed refuses it.
const HANDBOOK = "A05/exposed-files/git-folder.md";
const [HB_EDITOR, HB_SECRET] = await demoFences(HANDBOOK, "victim");
const [, HB_ADMIN] = await demoFences(HANDBOOK, "victim-link");
const hbFence = async (match: string) => demoFence(HANDBOOK, "attacker-terminal", match);
const HB_ADMIN_FORM: Step = { goto: HB_ADMIN!, shows: { selector: "form.signin-form", text: /Editor[\s\S]*Password/ } };
const HB_SIGN_IN = (shows: Shows): Step => ({ fill: { editor: HB_EDITOR!, secret: HB_SECRET! }, submit: "button[type=submit]", shows });
const HB_DRAFTS: Shows = { selector: ".handbook-drafts", text: /Salary review 2022 \(HR only, draft\)/ };
const HB_LANDING = { selector: "main", text: /Signed in as handbook[\s\S]*Drafts[\s\S]*Salary review 2022 \(HR only, draft\)/ };
const HB_PASSWORD = /^\+ {4}'admin_password' => 'Midnattsol-Handbook-19',$/m;

// xxe-file-read: the Victim pane is the attacker's own browser on Finance's page. Vulnerable's invoice shows
// /etc/passwd, then the payment run's SFTP settings in the note; Naive refuses file:// and the bare path reads the
// file; Fixed refuses any DOCTYPE and still previews a plain invoice.
const XXE = "A05/xxe/invoice-import.md";
// The Demo's order: Vulnerable P1, P2; Naive P2, P3; Fixed P3, the plain invoice (P2 and P3 appear twice).
const [XXE_PASSWD, XXE_FILE_URL, , XXE_BARE, , XXE_PLAIN] = await demoFences(XXE, "victim");
const xxePreview = (xml: string | undefined, shows: Shows): Step => ({ fill: { xml: xml! }, submit: "button[type=submit]", shows });
const XXE_NOTE = (text: RegExp): Shows => ({ selector: ".invoice-note", text });
const XXE_SFTP = XXE_NOTE(/password = DEMO-BANKGIROT-SFTP-NOT-REAL/);
const XXE_EXPANDED = /invoice import: DOCTYPE with external entity → expanded/;

// public-bucket: the Victim pane is the attacker's own browser on the shop's products page, and the listing is read in
// the terminal (curl | xmllint: a browser frame shows XML as run-together text). Vulnerable's listing names the labels
// and the label in the pane is Erik's (an SVG document: shown, not downloaded); Naive's listing is AccessDenied naming
// the bucket, the attacker's own AWS account lists it, and the label opens; Fixed refuses all three.
const BUCKET = "A05/cloud-storage/public-bucket.md";
const BK_AWS = (mode: string) => demoFence(BUCKET, "attacker-terminal", `s3://nordvik-shop-assets-${mode}`);
const BK_CURL = (mode: string) => demoFence(BUCKET, "attacker-terminal", `/v/public-bucket/${mode}/assets/`);
const bkOpen = (n: number, text: RegExp): Step => ({ openLink: n, plain: true, shows: { selector: ":root", text } });
const BK_DENIED = (mode: string) => new RegExp(`<Code>AccessDenied</Code>[\\s\\S]*<Resource>/nordvik-shop-assets-${mode}/</Resource>`);
const BK_LABEL: Shows = { selector: "svg:root", text: /Erik Lund[\s\S]*Kungsgatan 12[\s\S]*753 21 Uppsala/ };
const BK_ROOT_DENIED: Shows = { selector: ":root", text: /AccessDenied/ };

// cors-reflect-origin: the Victim pane is Erik's browser. He signs in (his Overview's widget reads his own account),
// then visits the attacker's refund check. Vulnerable's page reads his account through the echoed origin and sends
// it to the collector (loot/oob); Naive refuses the copied request's preflight, and the simple request without
// X-Requested-With lands; Fixed refuses both. Attacker fences, in page order: V 0 cors-account, 1 loot/oob; N 2
// cors-account, 3 cors-account-simple, 4 loot/oob; F 5 cors-account, 6 cors-account-simple.
const CORS = "A05/cors/reflected-origin.md";
const [CO_USER, CO_SECRET] = await demoFences(CORS, "victim");
const CO_SIGN_IN: Step = { fill: { customer: CO_USER!, secret: CO_SECRET! }, submit: "button[type=submit]", shows: { selector: ".account-facts", text: /Erik Lund[\s\S]*Refund account\s*SE00 1111 2222 3333 4444 5555/ } };
const CO_GREETS: Shows = { selector: "#refund", text: /Hi Erik Lund! Your refunds go to SE00 1111 2222 3333 4444 5555\./ };
const CO_UNREACHED: Shows = { selector: "#refund", text: /We could not reach your Nordvik account\./ };
const coRefund = (mode: string) => new RegExp(`/oob/${mode}/refund/erik\\.lund/SE0011112222333344445555`);
const CO_ATTACKER = new URL(ORIGINS.collector).origin;
const coTrace = (what: string) => new RegExp(`cors: ${what} from ${CO_ATTACKER.replace(/[.]/g, "\\.")} → `);

// clickjacking: the Victim pane is Erik's browser, and the build views are what the room sees of the attacker's prize
// game (the frame at half opacity). Vulnerable's requests page lines up under the bait, and the victim bot's real click
// accepts Anna's request; Naive refuses the requests page (Chromium's error page in the frame), and the Overview's card
// lines up and accepts; Fixed refuses both, and the Victim pane still shows its own pages. Attacker fences, in page
// order: V 0 prize-reveal; N 1 prize-reveal, 2 prize-overview-reveal; F 3 prize-reveal, 4 prize-overview-reveal.
// Victim-bot fences: V 0, N 1. Victim-link fences (account/sharing): V 0, N 1. Each row starts from the seed.
const CLICKJACKING = "A05/clickjacking/hidden-frame.md";
const [CJ_USER, CJ_SECRET] = await demoFences(CLICKJACKING, "victim");
const CJ_SIGN_IN: Step = { fill: { customer: CJ_USER!, secret: CJ_SECRET! }, submit: "button[type=submit]", shows: { selector: "main", text: /Anna Berg asks to see your invoices\.[\s\S]*Welcome back, erik\.lund/ } };
const CJ_BUILD_VIEW: Shows = { selector: ".caption", text: /Build view: the portal.s frame, lined up under the prize button/ };
const CJ_SHARED: Shows = { selector: ".setting", text: /Anna Berg can see your invoices\./ };
const CJ_NOT_SHARED: Shows = { selector: ".setting", text: /Nobody else can see your invoices\./ };
const cjTrace = (text: string) => new RegExp(`^${text.replace(/[./]/g, "\\$&")}$`);
/** The portal's frame inside the attacker's page, inside the Victim frame. */
async function cjFrame(page: Page) {
  const victim = await (await page.locator("iframe[data-victim]").elementHandle())?.contentFrame();
  return (await victim?.locator("#target").elementHandle())?.contentFrame();
}
/** The portal page loaded in the attacker's frame, and its Accept button is inside the bait's window. */
const cjLinedUp = (form: string) => async (page: Page) => {
  const game = page.frameLocator("iframe[data-victim]");
  const button = game.frameLocator("#target").locator(`${form} button`);
  await expect(button).toBeVisible();
  await expect(button).toHaveText("Accept");
  const win = (await game.locator(".window").boundingBox())!;
  const b = (await button.boundingBox())!;
  expect(b.x, "the button's left edge is inside the window").toBeGreaterThanOrEqual(win.x);
  expect(b.y, "its top").toBeGreaterThanOrEqual(win.y);
  expect(b.x + b.width, "its right edge").toBeLessThanOrEqual(win.x + win.width);
  expect(b.y + b.height, "its bottom").toBeLessThanOrEqual(win.y + win.height);
};
/** The portal refused the attacker's frame: Chromium's error page is in its place. */
const cjRefused = async (page: Page) => {
  await expect.poll(async () => (await cjFrame(page))?.url(), { message: "the frame is Chromium's error page" }).toMatch(/^chrome-error:\/\//);
};

const CASES: (TerminalCase & { before?: () => Promise<void> })[] = [
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "vulnerable",
    steps: [{ goto: FP_GUIDE!, shows: { selector: ".fp-table", text: /service\s*fjordprint\s*Service technician/ } }, fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, fpQueue(/Signed in as admin \(Administrator\)/)), FP_PAYSLIP],
    landing: { selector: ".fp-paper", text: /Nordvik AB · Payslip November 2021/ },
    trace: [/fjordprint: admin signed in with the factory password/],
  },
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "naive",
    steps: [fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, FP_REFUSED), fpSignIn(FP_SERVICE!, FP_SERVICE_SECRET!, fpQueue(/Signed in as service \(Service technician\)/)), FP_PAYSLIP],
    landing: { selector: ".fp-paper", text: /Maja Lindqvist · Accountant · 43 900 SEK/ },
    trace: [/fjordprint: sign-in refused for admin/, /fjordprint: service signed in with the factory password/],
  },
  {
    variant: "default-credentials",
    target: "intranet",
    mode: "fixed",
    steps: [fpSignIn(FP_ADMIN!, FP_ADMIN_SECRET!, FP_REFUSED), fpSignIn(FP_SERVICE!, FP_SERVICE_SECRET!, FP_REFUSED)],
    landing: FP_REFUSED,
    absent: [".fp-who"],
    trace: [/fjordprint: sign-in refused for service/],
  },
  {
    variant: "verbose-errors",
    target: "portal",
    mode: "vulnerable",
    steps: [VE_SIGN_IN, { goto: VE_BAD!, shows: { selector: ".debug-settings", text: new RegExp(`REPORTS_DATABASE_URL\\s*${VE_REPORTS_URL.replace(/[.]/g, "\\.")}`) } }],
    landing: { selector: "h1", text: /DatabaseError at \/invoices\/search/ },
    trace: [VE_SHOWN],
    afterwards: VE_LOOT,
  },
  {
    variant: "verbose-errors",
    target: "portal",
    mode: "naive",
    steps: [
      VE_SIGN_IN,
      { goto: VE_BAD!, shows: VE_GENERIC },
      { goto: VE_GOOD!, shows: { selector: "main", text: /NV-2021-0159[\s\S]*Download as JSON/ } },
      { goto: VE_API!, plain: true, shows: { selector: "body", text: new RegExp(`"REPORTS_DATABASE_URL":"${VE_REPORTS_URL.replace(/[.]/g, "\\.")}"`) } },
    ],
    landing: { selector: "body", text: /"stack":"error: invalid input syntax[\s\S]*?\\n\s+at / },
    trace: [VE_REFERENCE, VE_SHOWN],
    afterwards: VE_LOOT,
  },
  {
    variant: "verbose-errors",
    target: "portal",
    mode: "fixed",
    steps: [VE_SIGN_IN, { goto: VE_BAD!, shows: VE_GENERIC }, { goto: VE_API!, plain: true, shows: { selector: "body", text: VE_GENERIC_JSON } }],
    landing: { selector: "body", text: VE_GENERIC_JSON },
    trace: [VE_REFERENCE],
  },
  {
    variant: "debug-switch-user",
    target: "shop",
    mode: "vulnerable",
    steps: [SU_SIGN_IN(true), { goto: SU_DEBUG!, shows: { selector: "main", text: /Switch user: on, for any signed-in user\. Add \?_switch_user=<customer name> to any address\./ } }, suAdmin("vulnerable")],
    landing: SU_ADMIN_LANDING,
    trace: [SU_ALLOWED],
  },
  {
    variant: "debug-switch-user",
    target: "shop",
    mode: "naive",
    steps: [SU_SIGN_IN(false), { goto: SU_DEBUG!, plain: true, shows: { selector: "body", text: /^Not found$/ } }, suAdmin("naive")],
    landing: SU_ADMIN_LANDING,
    absent: [".dev-toolbar"],
    trace: [SU_ALLOWED],
  },
  {
    variant: "debug-switch-user",
    target: "shop",
    mode: "fixed",
    steps: [SU_SIGN_IN(false), { goto: SU_SWITCH!, shows: { selector: "h1", text: /Welcome back, anna\.berg/ } }],
    landing: { selector: "h1", text: /Welcome back, anna\.berg/ },
    absent: [".dev-toolbar", ".greeting"],
    trace: [/switch user: anna\.berg → admin refused \(switching is off\)/],
  },
  {
    variant: "exposed-git",
    target: "intranet",
    mode: "vulnerable",
    // Apache's own listing is exempt from the fit check (the plan's Global Constraints): `plain` skips it.
    steps: [{ openLink: 0, plain: true, shows: { selector: "h1", text: /Index of \/v\/exposed-git\/vulnerable\/\.git/ } }, HB_ADMIN_FORM, HB_SIGN_IN(HB_DRAFTS)],
    landing: HB_LANDING,
    trace: [/handbook: editor signed in/],
    afterwards: { run: [await hbFence("git-dumper"), await hbFence("~/handbook-vulnerable log")], prints: HB_PASSWORD },
  },
  {
    variant: "exposed-git",
    target: "intranet",
    mode: "naive",
    steps: [{ openLink: 0, shows: { selector: "h1", text: /Page not found/ } }, HB_ADMIN_FORM, HB_SIGN_IN(HB_DRAFTS)],
    landing: HB_LANDING,
    trace: [/handbook: editor signed in/],
    afterwards: { run: [await hbFence("handbook-backup.tar.gz | tar xz"), await hbFence("~/naive/handbook log")], prints: HB_PASSWORD },
  },
  {
    variant: "exposed-git",
    target: "intranet",
    mode: "fixed",
    steps: [HB_ADMIN_FORM, HB_SIGN_IN({ selector: "p.alert", text: /Wrong editor name or password\./ })],
    landing: { selector: "p.alert", text: /Wrong editor name or password\./ },
    absent: [".handbook-drafts"],
    trace: [/handbook: sign-in refused/],
    afterwards: { run: [await hbFence("/v/exposed-git/fixed/FUZZ")], prints: /^\s*$/ },
  },
  {
    variant: "xxe-file-read",
    target: "intranet",
    mode: "vulnerable",
    steps: [xxePreview(XXE_PASSWD, XXE_NOTE(/root:x:0:0:root:\/root:\/bin\/bash/)), xxePreview(XXE_FILE_URL, XXE_SFTP)],
    landing: { selector: "main", text: /Fjällgear AB[\s\S]*12 450[\s\S]*user = nordvik-payments\s*password = DEMO-BANKGIROT-SFTP-NOT-REAL/ },
    trace: [XXE_EXPANDED],
  },
  {
    variant: "xxe-file-read",
    target: "intranet",
    mode: "naive",
    steps: [xxePreview(XXE_FILE_URL, { selector: "p.alert", text: /Invoices may not point to files\./ }), xxePreview(XXE_BARE, XXE_SFTP)],
    landing: XXE_SFTP,
    absent: ["p.alert"],
    trace: [/invoice import: refused \(file:\/\/\)/, XXE_EXPANDED],
  },
  {
    variant: "xxe-file-read",
    target: "intranet",
    mode: "fixed",
    steps: [xxePreview(XXE_BARE, { selector: "p.alert", text: /Invoices with a DOCTYPE are not accepted\./ }), xxePreview(XXE_PLAIN, XXE_NOTE(/Winter boots, 30 pairs/))],
    landing: { selector: ".invoice-preview", text: /Fjällgear AB\s*FG-2021-1188\s*12 450/ },
    absent: ["p.alert"],
    trace: [/invoice import: refused \(DOCTYPE\)/],
  },
  {
    variant: "public-bucket",
    target: "shop",
    mode: "vulnerable",
    attacker: { run: [await BK_CURL("vulnerable")], prints: /^ +<Key>labels\/2021-11-30\/order-1042\.svg<\/Key>$/m },
    steps: [bkOpen(0, /Erik Lund/)],
    landing: BK_LABEL,
    trace: [/cdn: GET \/nordvik-shop-assets-vulnerable\/ → 200 ListBucketResult \(6 keys\)/, /cdn: GET \/nordvik-shop-assets-vulnerable\/labels\/2021-11-30\/order-1042\.svg → 200 image\/svg\+xml/],
  },
  {
    variant: "public-bucket",
    target: "shop",
    mode: "naive",
    attacker: { run: [await BK_CURL("naive")], prints: BK_DENIED("naive") },
    steps: [bkOpen(1, /Erik Lund/)],
    landing: BK_LABEL,
    trace: [/cdn: GET \/nordvik-shop-assets-naive\/ → 403 AccessDenied/],
    afterwards: { run: [await BK_AWS("naive")], prints: /labels\/2021-11-30\/order-1042\.svg[\s\S]*order-1043\.svg[\s\S]*order-1044\.svg/ },
  },
  {
    variant: "public-bucket",
    target: "shop",
    mode: "fixed",
    attacker: { run: [await BK_CURL("fixed")], prints: BK_DENIED("fixed") },
    steps: [bkOpen(2, /AccessDenied/)],
    landing: BK_ROOT_DENIED,
    absent: ["svg"],
    trace: [/cdn: GET \/nordvik-shop-assets-fixed\/ → 403 AccessDenied/],
    // The fence fails on Fixed (AccessDenied, exit 254): `; true` lets the row read what it printed.
    afterwards: { run: [`${await BK_AWS("fixed")} 2>&1; true`], prints: /\(AccessDenied\) when calling the ListObjectsV2 operation: Access Denied/ },
  },
  {
    variant: "cors-reflect-origin",
    target: "portal",
    mode: "vulnerable",
    steps: [CO_SIGN_IN, { openAttacker: 0, shows: CO_GREETS }, { openAttacker: 1, shows: { selector: "tbody", text: coRefund("vulnerable") } }],
    landing: { selector: "tbody", text: coRefund("vulnerable") },
    collector: { matches: [coRefund("vulnerable")] },
    trace: [new RegExp(`${coTrace("preflight").source}allowed`), new RegExp(`${coTrace("GET api/account").source}allowed with credentials`)],
  },
  {
    variant: "cors-reflect-origin",
    target: "portal",
    mode: "naive",
    name: "plain",
    steps: [CO_SIGN_IN, { openAttacker: 2, shows: CO_UNREACHED }],
    landing: CO_UNREACHED,
    collector: { none: /\/oob\/naive\// },
    trace: [new RegExp(`${coTrace("preflight").source}refused \\(not on the list\\)`)],
  },
  {
    variant: "cors-reflect-origin",
    target: "portal",
    mode: "naive",
    name: "simple",
    steps: [CO_SIGN_IN, { openAttacker: 3, shows: CO_GREETS }, { openAttacker: 4, shows: { selector: "tbody", text: coRefund("naive") } }],
    landing: { selector: "tbody", text: coRefund("naive") },
    collector: { matches: [coRefund("naive")] },
    trace: [new RegExp(`${coTrace("GET api/account").source}allowed with credentials`)],
  },
  {
    variant: "cors-reflect-origin",
    target: "portal",
    mode: "fixed",
    steps: [CO_SIGN_IN, { openAttacker: 5, shows: CO_UNREACHED }, { openAttacker: 6, shows: CO_UNREACHED }],
    landing: CO_UNREACHED,
    collector: { none: /\/oob\/fixed\// },
    trace: [new RegExp(`${coTrace("preflight").source}refused \\(not on the list\\)`), new RegExp(`${coTrace("GET api/account").source}refused \\(not on the list\\)`)],
  },
  {
    variant: "clickjacking",
    target: "portal",
    mode: "vulnerable",
    name: "build view",
    before: resetA05Portal,
    steps: [CJ_SIGN_IN, { openAttacker: 0, shows: CJ_BUILD_VIEW, then: cjLinedUp("#request-accept") }],
    landing: CJ_BUILD_VIEW,
    trace: [cjTrace("framing: no frame-ancestors on /account/sharing/requests")],
  },
  {
    variant: "clickjacking",
    target: "portal",
    mode: "vulnerable",
    name: "game",
    before: resetA05Portal,
    steps: [CJ_SIGN_IN, { runVictim: 0 }, { openLink: 0, shows: CJ_SHARED }],
    landing: CJ_SHARED,
    trace: [cjTrace("sharing: erik.lund accepted anna.berg")],
  },
  {
    variant: "clickjacking",
    target: "portal",
    mode: "naive",
    name: "build views",
    before: resetA05Portal,
    steps: [CJ_SIGN_IN, { openAttacker: 1, shows: CJ_BUILD_VIEW, then: cjRefused }, { openAttacker: 2, shows: CJ_BUILD_VIEW, then: cjLinedUp("#overview-accept") }],
    landing: CJ_BUILD_VIEW,
    trace: [cjTrace("framing: frame-ancestors on /account/sharing/requests"), cjTrace("framing: no frame-ancestors on /overview")],
  },
  {
    variant: "clickjacking",
    target: "portal",
    mode: "naive",
    name: "game",
    before: resetA05Portal,
    steps: [CJ_SIGN_IN, { runVictim: 1 }, { openLink: 1, shows: CJ_SHARED }],
    landing: CJ_SHARED,
    trace: [cjTrace("sharing: erik.lund accepted anna.berg")],
  },
  {
    variant: "clickjacking",
    target: "portal",
    mode: "fixed",
    before: resetA05Portal,
    steps: [CJ_SIGN_IN, { openAttacker: 3, shows: CJ_BUILD_VIEW, then: cjRefused }, { openAttacker: 4, shows: CJ_BUILD_VIEW, then: cjRefused }, { goto: "account/sharing", shows: CJ_NOT_SHARED }],
    landing: CJ_NOT_SHARED,
    trace: [cjTrace("framing: frame-ancestors on /account/sharing/requests"), cjTrace("framing: frame-ancestors on /overview")],
  },
];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      // The Callbacks page lists the mode's last 20 callbacks: start from an empty log so it fits the pane.
      if (c.collector) await clearCollector();
      // A lesson whose rows change its data starts each from the seed.
      if (c.before) await c.before();
      if (c.attacker) {
        // The lesson's terminal fence that comes before the Victim steps, with the same 10 s bound.
        const r = await inAttacker(c.attacker.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        // The lesson's terminal fence for the same mode, with the 10 s bound every A05 terminal fence has (R23).
        const r = await inAttacker(c.afterwards.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

test("the A05 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});

// The Overview's widget reads the API from the address the page gives it, not one relative to the page's own URL, so
// a trailing slash (`overview/`) still loads Erik's account.
test("cors-reflect-origin: the Overview's widget loads at overview and at overview/ in every mode", async ({ page }) => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const base = `${ORIGINS.portal}/v/cors-reflect-origin/${mode}/`;
    const signIn = await page.request.post(`${base}login`, { form: { customer: CO_USER!, secret: CO_SECRET! }, maxRedirects: 0 });
    expect(signIn.status(), mode).toBe(303);
    for (const path of ["overview", "overview/"]) {
      await page.goto(`${base}${path}`);
      await expect(page.locator('dd[data-field="name"]'), `${mode} ${path}`).toHaveText("Erik Lund");
      await expect(page.locator("[data-account-status]"), `${mode} ${path}`).toHaveText("");
    }
  }
});
