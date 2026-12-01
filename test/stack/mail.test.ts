import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ORIGINS, compose, inAttacker } from "./helpers.ts";

const MAIL = "http://10.68.0.15:8025";
const ANNA = "anna.berg@nordvik.example";
const ERIK = "erik.lund@nordvik.example";
const ANNA_SECRET = "lingon-sylt-12"; // secret-scan:allow
const ERIK_SECRET = "kanelbulle-88"; // secret-scan:allow
/** The mail's public origin (the gateway's 8092), the one Origin its sign-in and sign-out take besides none. */
const PUBLIC = ORIGINS.mail;

/** POSTs a message from inside the portal's container (10.68.0.12, the only allowed sender); prints `STATUS <n>`. */
const postFromPortal = (body: unknown) =>
  compose(
    "exec", "-T", "portal", "node", "-e",
    `fetch(${JSON.stringify(`${MAIL}/api/messages`)},{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(JSON.stringify(body))},signal:AbortSignal.timeout(5000)}).then(r=>console.log("STATUS "+r.status),e=>{console.log("FAILED "+(e.cause?.code??e.name));process.exit(1)})`,
  );

/** Runs curl in the attacker box with a cookie jar of its own; returns its stdout. */
async function curl(args: string): Promise<string> {
  const r = await inAttacker([`curl -s -m 5 ${args}`]);
  return r.stdout;
}

test("only the portal may post mail", async () => {
  const body = JSON.stringify({ from: "no-reply@nordvik.example", to: ANNA, subject: "Spoofed", text: "Not from the portal" });
  const r = await inAttacker([`curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'content-type: application/json' --data-binary '${body}' ${MAIL}/api/messages`]);
  assert.equal(r.stdout.trim(), "403", r.stdout + r.stderr);
  const shop = await compose("exec", "-T", "shop", "node", "-e", `fetch("${MAIL}/api/messages",{method:"POST",headers:{"content-type":"application/json"},body:${JSON.stringify(body)}}).then(r=>console.log(r.status))`);
  assert.equal(shop.stdout.trim(), "403");
  // The sender is the connection's address: a forwarded-for header naming the portal changes nothing.
  const forged = await inAttacker([`curl -s -m 5 -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 10.68.0.12' -H 'content-type: application/json' --data-binary '${body}' ${MAIL}/api/messages`]);
  assert.equal(forged.stdout.trim(), "403", forged.stdout + forged.stderr);
});

test("the portal's mail reaches the mailbox, and only its owner reads it", { timeout: 60_000 }, async () => {
  const subject = `Your password reset code ${randomUUID().slice(0, 8)}`;
  const text = "Your code is 123456.\nReset it here: http://127.0.0.1:8082/app/reset <b>not bold</b>";
  const posted = await postFromPortal({ from: "no-reply@nordvik.example", to: ANNA, subject, text });
  assert.match(posted.stdout, /^STATUS 202$/m, posted.stdout + posted.stderr);
  // Bad bodies are a 400, from the portal too.
  for (const bad of [{ to: ANNA, subject, text }, { from: "a", to: ANNA, subject: "x".repeat(201), text }, { from: "a", to: ANNA, subject, text: "x".repeat(4001) }, { from: "a", to: 5, subject, text }]) {
    assert.match((await postFromPortal(bad)).stdout, /^STATUS 400$/m, JSON.stringify(bad).slice(0, 80));
  }
  // An unknown recipient is dropped silently.
  assert.match((await postFromPortal({ from: "a", to: "nobody@nordvik.example", subject, text })).stdout, /^STATUS 202$/m);

  const jar = `/tmp/mail-${randomUUID()}.jar`;
  // Erik's secret on Anna's address: the sign-in page again, no session.
  const wrong = await curl(`-c ${jar}-wrong -D - --data-urlencode address=${ANNA} --data-urlencode secret=${ERIK_SECRET} ${MAIL}/login`);
  assert.match(wrong, /^HTTP\/1\.1 200/m, wrong);
  assert.match(wrong, /Wrong address or password\./);
  assert.doesNotMatch(wrong, /set-cookie/i, "no session on a wrong secret");
  assert.ok(!wrong.includes(subject), "no mail on the refusal page");

  const ok = await curl(`-c ${jar} -D - -o /dev/null --data-urlencode address=${ANNA} --data-urlencode secret=${ANNA_SECRET} ${MAIL}/login`);
  assert.match(ok, /^HTTP\/1\.1 303/m, ok);
  assert.match(ok, /set-cookie: nordvik_mail_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax/i, ok);
  const inbox = await curl(`-b ${jar} -D - ${MAIL}/`);
  assert.match(inbox, /^HTTP\/1\.1 200/m, inbox);
  assert.match(inbox, /<title>[^<]*Fjordpost Mail/);
  assert.match(inbox, /content-security-policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors http:\/\/127\.0\.0\.1:8080\r?$/im);
  assert.match(inbox, /<html lang="en" data-presenter-origin="http:\/\/127\.0\.0\.1:8080">/);
  assert.match(inbox, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.ok(inbox.includes(subject), "Anna sees the portal's message");
  assert.ok(inbox.includes(ANNA), "her own address");
  assert.match(inbox, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/, "the time it arrived");
  assert.ok(inbox.includes('<a href="http://127.0.0.1:8082/app/reset">http://127.0.0.1:8082/app/reset</a>'), "the portal link is a link");
  assert.ok(inbox.includes("&lt;b&gt;not bold&lt;/b&gt;"), "the text is escaped");

  // Erik, signed in with his own secret, sees his mailbox and not Anna's message.
  const erikJar = `${jar}-erik`;
  const erik = await curl(`-c ${erikJar} -D - -o /dev/null --data-urlencode address=${ERIK} --data-urlencode secret=${ERIK_SECRET} ${MAIL}/login`);
  assert.match(erik, /^HTTP\/1\.1 303/m, erik);
  const erikInbox = await curl(`-b ${erikJar} -D - ${MAIL}/`);
  assert.match(erikInbox, /^HTTP\/1\.1 200/m, erikInbox);
  assert.ok(erikInbox.includes(ERIK), "his own address");
  assert.ok(!erikInbox.includes(subject), "not Anna's message");

  // Signing out ends the session.
  await curl(`-b ${jar} -X POST -o /dev/null ${MAIL}/logout`);
  const after = await curl(`-b ${jar} -o /dev/null -w '%{http_code} %{redirect_url}' ${MAIL}/`);
  assert.match(after, /^303 .*\/login$/, after);
  await inAttacker([`rm -f ${jar} ${jar}-wrong ${jar}-erik`]);
});

test("a mailbox without a session is a sign-in page", async () => {
  const r = await curl(`-o /dev/null -w '%{http_code} %{redirect_url}' ${MAIL}/`);
  assert.match(r, /^303 .*\/login$/, r);
  const page = await curl(`'${MAIL}/login?address=${ANNA}'`);
  assert.match(page, /Fjordpost Mail/);
  assert.match(page, /<form method="post" action="login" autocomplete="off"/);
  assert.match(page, new RegExp(`name="address" value="${ANNA.replaceAll(".", "\\.")}"`), "the address is filled in");
  assert.match(page, /name="secret" type="text" class="masked"/);
  assert.doesNotMatch(page, /type="password"/);
  const bogus = await curl(`-o /dev/null -w '%{http_code}' -b 'nordvik_mail_session=forged' ${MAIL}/`);
  assert.equal(bogus, "303", "a made-up token is no session");
});

test("the sign-in and sign-out refuse a foreign Origin, and take the mail's own or none", async () => {
  const jar = `/tmp/mail-${randomUUID()}.jar`;
  const signIn = (origin: string | null) =>
    curl(`-c ${jar} -o /dev/null -w '%{http_code}' ${origin === null ? "" : `-H 'Origin: ${origin}'`} --data-urlencode address=${ANNA} --data-urlencode secret=${ANNA_SECRET} ${MAIL}/login`);
  for (const foreign of ["http://127.0.0.1:8091", "http://127.0.0.1:8082", "http://evil.example", "null"]) {
    const r = await curl(`-D - -o /dev/null -H 'Origin: ${foreign}' --data-urlencode address=${ANNA} --data-urlencode secret=${ANNA_SECRET} ${MAIL}/login`);
    assert.match(r, /^HTTP\/1\.1 403/m, `Origin ${foreign}: ${r}`);
    assert.doesNotMatch(r, /set-cookie/i, `Origin ${foreign}: no session`);
  }
  assert.equal(await signIn(PUBLIC), "303", "the mail's own origin");
  assert.equal(await signIn(null), "303", "no Origin (the attacker box)");
  // Sign-out: a foreign Origin is refused and the session stays; the mail's own ends it.
  assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' -H 'Origin: http://127.0.0.1:8091' -X POST ${MAIL}/logout`), "403");
  assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' ${MAIL}/`), "200", "still signed in");
  assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' -H 'Origin: ${PUBLIC}' -X POST ${MAIL}/logout`), "303");
  assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' ${MAIL}/`), "303", "signed out");
  await inAttacker([`rm -f ${jar} ${jar}-x`]);
});

test("signing in again ends the session the old cookie held", async () => {
  const jar = `/tmp/mail-${randomUUID()}.jar`;
  const signIn = () => curl(`-b ${jar} -c ${jar} -o /dev/null -w '%{http_code}' --data-urlencode address=${ANNA} --data-urlencode secret=${ANNA_SECRET} ${MAIL}/login`);
  assert.equal(await signIn(), "303");
  const oldToken = (await inAttacker([`cat ${jar}`])).stdout.match(/nordvik_mail_session\s+(\S+)/)?.[1];
  assert.ok(oldToken, "a session cookie was set");
  assert.equal(await signIn(), "303", "signed in again with the old cookie sent");
  assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' ${MAIL}/`), "200", "the new cookie reads the inbox");
  assert.equal(await curl(`-o /dev/null -w '%{http_code}' -H 'Cookie: nordvik_mail_session=${oldToken}' ${MAIL}/`), "303", "the old cookie no longer reads the inbox");
  await inAttacker([`rm -f ${jar}`]);
});

test("a mailbox's sign-in page shows its form even when that mailbox is signed in, so the guide's mailbox steps run twice without a Reset", async () => {
  const jar = `/tmp/mail-${randomUUID()}.jar`;
  // The guide's victim-mail step opens login?address=<mailbox>, and its next step types the password. Twice in a row:
  for (const round of [1, 2]) {
    const form = await curl(`-b ${jar} -w '\n%{http_code}' '${MAIL}/login?address=${encodeURIComponent(ANNA)}'`);
    assert.match(form, /\n200$/, `round ${round}: ${form.slice(-200)}`);
    assert.match(form, new RegExp(`name="address" value="${ANNA.replaceAll(".", "\\.")}"`), `round ${round}`);
    assert.match(form, /name="secret"/, `round ${round}: the password field is there to type into`);
    const set = await curl(`-b ${jar} -c ${jar} -D - -o /dev/null --data-urlencode address=${ANNA} --data-urlencode secret=${ANNA_SECRET} ${MAIL}/login`);
    assert.match(set, /^HTTP\/1\.1 303/m, `round ${round}`);
    assert.match(set, /set-cookie: nordvik_mail_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax\r?$/im, set);
    assert.equal(await curl(`-b ${jar} -o /dev/null -w '%{http_code}' ${MAIL}/`), "200", `round ${round}: the inbox`);
  }
  // Another mailbox's address: its sign-in page, with that address filled in.
  const other = await curl(`-b ${jar} -w '\n%{http_code}' '${MAIL}/login?address=${ERIK}'`);
  assert.match(other, /\n200$/, other.slice(-200));
  assert.match(other, new RegExp(`name="address" value="${ERIK.replaceAll(".", "\\.")}"`));
  await inAttacker([`rm -f ${jar}`]);
});
