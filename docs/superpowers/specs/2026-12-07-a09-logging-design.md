# A09 Security Logging and Monitoring Failures: design

Amends the main design ([2026-11-27-owasptop10-design.md](2026-11-27-owasptop10-design.md), A09 catalogue) with the
demo review's A09 paragraph (`.superpowers/demo-review/planned.md`) and the owner's standing direction of 2026-12-07
("continue with all steps", go with the recommendations).

## Intent

A09 shows developers that an attack they cannot see is an attack they cannot stop. Every lesson replays an attack the
room has already seen in another category, then opens Nordvik's own log viewer: on Vulnerable the attack left no
useful trace (or left a dangerous one), on Naive the trace is there but incomplete or easy to dodge, and on Fixed the
log line and the alert the defender needed are on the page.

## The A09 testing rule (amends the spec's "succeeds on Vulnerable, fails on Fixed")

A09's Fixed usually *detects* rather than blocks, so the stack tests assert the evidence, not the refusal:

- **Vulnerable:** the replayed attack succeeds and the log viewer shows nothing that identifies it (or shows the
  leaked secret, or the forged entry).
- **Naive:** the plain attack is now logged or alerted, and the lesson's bypass (a slower rate, a different encoding,
  deleting the same-box copy) leaves the defender blind again.
- **Fixed:** the log viewer shows the specific log line and the alert for both the plain attack and Naive's bypass;
  where the lesson's flaw is in the log itself (secrets, injection), Fixed's log no longer carries the secret or the
  forged entry. The assertion is always the real log line or alert text on the viewer page.

## Lessons (proposed lineup)

Every lesson has Vulnerable, Naive and Fixed modes and the usual five steps.

| # | id (working) | system | the failure | lands on |
|---|---|---|---|---|
| 1 | `attack-leaves-no-trace` | shop (A03's UNION search replayed as one fence) + the log viewer | the search logs nothing on a SQL error or a suspicious query | the viewer: empty on Vulnerable; on Fixed a security event with the input and the source |
| 2 | `secrets-in-logs` | portal (sign-in and password reset) + the viewer | the request logger writes the whole body and query string | Erik's password and a reset token in the viewer (Vulnerable); Naive masks `password` but the token in the URL remains; Fixed redacts by allowlist |
| 3 | `log-injection` | portal or intranet sign-in + the viewer | a user name with a line break forges a "login succeeded for admin" line | the forged line in the viewer; Naive strips `\n` but not `\r` or U+2028; Fixed writes structured entries the forgery can't break |
| 4 | `brute-force-no-alert` | intranet SSO (A07's hydra replayed as one fence) + the viewer's alerts | failures are logged but nothing alerts | no alert on Vulnerable; Naive alerts per IP and a slow spray stays under it; Fixed alerts per account and on the overall failure rate |
| 5 | `logs-deleted-after-rce` | intranet (A03's command injection replayed) + an off-box log store | the logs live on the compromised box | the attacker's `rm` empties the viewer on Vulnerable; Naive's same-box backup goes too; Fixed's shipped copy in the log store still shows the attack |

If a lesson's infrastructure proves too heavy in its spike, it drops to the backlog rather than being faked.

## Decisions

- **The log viewer is a Nordvik target page, not a presenter pane (demo review).** It is "Nordvik Ops · Logs", a
  staff page light only, with frame.js like every target page. The presenter is unchanged. (Plan ruling, 2026-12-07:
  each lesson's own target serves it at `ops/logs` under the mode, because a Victim link opens only the lesson's own
  target and the trace accepts events only from it; one intranet viewer would need a new fence kind or a port.)
- **Replays are one fence each.** Lessons 1, 4 and 5 replay A03's or A07's attack as a single `attacker-terminal`
  fence (or a victim-bot run), so each lesson stays near five minutes and within R1.
- **The off-box log store (lesson 5) is a new service** behind an `a09` Compose profile using the A06/A08 profile
  machinery (`needs:`), hardened like targets, no published port, a fixed `nordvik` address below .128 (or a dedicated
  internal network), append-only from the shipping side, read by the viewer. It holds lab logs only, capped, and
  Reset clears it.
- **Code execution stays on a fixed command set** (A08's rule): lesson 5's payload only deletes the log files and
  reports, nothing interactive.
- **Per-mode state:** every log line and alert carries its `<variant>/<mode>` scope; the viewer shows one mode;
  Reset clears them. Logs are bounded (lines per scope, bytes per line).
- **Secrets in logs are the lab's fake demo values** (A07's demo passwords, a fresh reset token), never real keys.
- **If a safety check refuses a lesson's content while building, that lesson pauses** (backlog entry); nothing is
  reworded to get past it.

## Constraints (unchanged)

Containment is a hard invariant; the presenter is not vulnerable; VULNERABLE ON PURPOSE + nosemgrep; Demo budget R1;
targets light only; no version bump (the owner numbers releases).

## Left to the builder (the plan)

Where the viewer lives and how each target ships its lines to it, the log format, each Naive's exact rule, the alert
thresholds, the log store's design, the replay fences, teaching order, and the stack and browser rows.
