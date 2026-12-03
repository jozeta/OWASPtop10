# A06 Vulnerable and Outdated Components: design

Amends the main design ([2026-11-27-owasptop10-design.md](2026-11-27-owasptop10-design.md), A06 catalogue,
Architecture, Profiles) with the owner's choices of 2026-12-03 and the demo review's A06 paragraph
(`.superpowers/demo-review/planned.md`).

## Intent

A06 shows developers that a dependency they never wrote is still their code: a known CVE in an old
component is as exploitable as their own bug, and "we upgraded" is not a fix unless the new version is
out of the advisory's range. Each lesson is realistic (a Nordvik system that would plausibly still run
the old component), simple to follow, and lands on something the room can see.

## Lessons (owner-approved lineup)

Every lesson has Vulnerable, Naive and Fixed modes and the usual five steps. The Naive mode is a
plausible half-measure: an upgrade that stays inside the vulnerable range, or a filter in front of the
old component.

| # | id (working) | system | the component | lands on |
|---|---|---|---|---|
| 1 | `shellshock-cgi` | intranet | an old NAS (or printer) admin page whose status script is a Bash CGI, with a Bash built from a pre-Shellshock source | the CGI's own answer carrying the command's output, in the Victim pane or the terminal |
| 2 | `jquery-xss` | shop | an outdated jQuery (a known XSS in a selector or `html()` path) | the shop page running the attacker's script (a visible change, never `alert()`) |
| 3 | `lodash-pollution` | portal | an old lodash `merge`/`defaultsDeep` | `{"__proto__":{"isAdmin":true}}` opens the back office |
| 4 | `imagemagick-file-read` | portal (+ a converter) | ImageMagick with CVE-2022-44268 (PNG text profile) | the downloaded avatar thumbnail holds `/etc/passwd` |
| 5 | `log4shell` | `legacy-java` (internal) | Log4j 2.14.x with JNDI lookups | first the attacker's LDAP listener logs the lookup, then the payload's command output lands on the collector's Callbacks page (`loot/oob`) in the Victim pane |

Teaching order and `order:` values are the builder's call (simplest first is the default).

## Decisions

- **`log4shell` is paused (2026-12-03).** A safety check stopped the planning of A06 before any plan
  was written; under the fallback below, Log4Shell (the likeliest trigger) pauses with a docs/backlog.md
  entry and A06 is planned with the other four lessons. Nothing of it is built. The `a06` profile is
  still built, for the image converter.

- **Log4Shell ends on the Callbacks page, not a shell (owner, 2026-12-03).** The payload runs a few
  fixed commands (`id`, `hostname`, …) and sends their output as an HTTP callback to the collector; no
  interactive reverse shell (that stays with the paused `cmdi-reverse-shell`). The callback reaches only
  the attacker box.
- **Finding the version is every lesson's first step, not a lesson.** The network is offline, so the
  attacker box ships an offline advisory snapshot (a small, self-authored or vendored data file covering
  exactly the lessons' components) and a tool that reads it; Trivy/grype/`npm audit` against the
  internet are out.
- **lodash pollution is per process.** Each mode runs in its own process (or the pollution is otherwise
  confined to that mode), so a polluted prototype never reaches another mode, lesson or target.
- **Log4Shell's JDK must still load remote code**, or the second step fails silently: pin a JDK where
  the chosen JNDI path works (old `trustURLCodebase`, or a local factory gadget such as Tomcat's
  `BeanFactory`); a spike decides.
- **Shellshock is plausible only as an old appliance page** (NAS or printer admin on the intranet), never
  a "company CGI script in 2026".
- **Profiles are built now.** `legacy-java` and the image converter (and the attacker's LDAP listener, if
  it is a separate process) sit behind an `a06` Compose profile; the presenter shows how to start a
  missing one; containment config, Reset and `stack.yml` handle absent services. Moving A05's `storage`
  and A10's services behind profiles is not part of A06 (backlog R4/R3).
- **If a safety check refuses a lesson's content while building, that lesson pauses** (like the A03
  four), recorded in docs/backlog.md; the content is not reworded to get past it.

## Constraints (unchanged)

Containment is a hard invariant: no new published port, no gateway change, no new capability, every new
service hardened like a target (read-only, `cap_drop: [ALL]`, `no-new-privileges`, non-root, limits,
`nordvik.resettable`), internal networks only, base images pinned by digest, old components fetched at
build time with pinned hashes or built from pinned source. Old components get Dependabot ignore rules and
audit waivers. Vulnerable/Naive files carry `VULNERABLE ON PURPOSE` and `nosemgrep`. No fake demos: stack
tests prove the attack on Vulnerable, the bypass on Naive, and both failing on Fixed. Demo budget R1.

## Left to the builder (the plan)

Exact versions (pinned by spikes), the CVE paths for jQuery and lodash, which systems host the converter
and `legacy-java` and how the room reaches them, the Naive bypass for each lesson, the advisory snapshot's
format, and the profile machinery's shape.
