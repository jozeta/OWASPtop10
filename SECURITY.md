# Security Policy

## What counts as a security problem here

The Broken Lab (this repository, OWASPtop10) is **intentionally vulnerable**. The Nordvik targets (`targets/**`) contain real,
exploitable flaws in their `vulnerable` and `naive` modes, and that is the point of the project.
Those flaws are not security bugs.

The only supported deployment is the Docker Compose stack in this repository, on a single-user
machine, with every port published on `127.0.0.1`. Within that deployment, anything that lets an
attack **escape** is a security bug:

- reaching the internet, the host or another machine from a target or the attacker box;
- reaching the Docker socket, the resetter or the presenter's public listener from a target;
- a port published on anything but loopback;
- a vulnerability in the presenter app itself (XSS through trace events or lesson rendering,
  CSRF on Reset or Send to terminal, and so on);
- a Reset that leaves a compromise behind, or a resetter that restarts anything beyond this
  project's labelled containers.

## Reporting a vulnerability

Use the repository's **Security** tab → **Report a vulnerability** on GitHub
(`jozeta/OWASPtop10`), and **do not open a public issue** with the details. If that button is missing, open an
issue that only asks for a private contact, with nothing about the problem in it. Include what you found, how to
reproduce it, and the impact you expect.

This is a personal project maintained in spare time. You can expect an acknowledgement within a
week, and fixes as soon as practical.

## Supported versions

Only the latest version on the `main` branch receives security fixes.

## Threat model

### Assets

- The presenter's machine: its files, its network and its Docker Engine (whoever controls the Docker
  socket controls the host).
- Other machines on the presenter's network (the lab must never be reachable from them, nor reach
  them).
- The integrity of the presenter app: what the audience sees must be what the targets really did,
  and Reset must really restore the lab.

### Untrusted input

- **Everything a target sends.** After a demo, assume an attacker controls every Nordvik container.
  That covers trace events posted to the presenter's trace intake and any HTML a target serves into
  the Victim pane. Output in the attacker terminal is untrusted too: it shows what targets answered.
- **The attacker box is operator-controlled, not untrusted.** It is the presenter's own tool: only
  the presenter types into it (directly or with Send), and it runs only the lessons' commands
  against the targets. It sits on `front` with the presenter's public app, so from its shell you can
  reach `10.67.0.10:8080` directly, past the gateway's Host and Sec-Fetch-Site checks, and forge
  any `Origin`. That lets it do what the presenter page can: start a Reset (`POST /api/reset`) and
  type into its own terminal (`POST /api/terminal/send`). It can't reach the resetter or the Docker
  socket (`control`), the host or the internet. This is accepted because the box has no more power
  than the person at the keyboard, and the targets, which are untrusted, can't reach `front` at all.
  A later lesson that runs untrusted payloads on the attacker box (for example a reverse shell a
  target opens into it, or a downloaded tool) would need `front` split first: one network for
  gateway↔presenter, another for gateway↔attacker and presenter↔keys service.
- **The trace intake accepts forged events by design.** Targets and the attacker box can all post to
  `10.68.0.10:8079/api/trace`. The presenter validates each event (schema, size, kind), accepts it
  only for a known variant and only when the event's service owns that variant, and renders it as
  text. It cannot tell who on the `nordvik` network sent it, so a forged event can put misleading
  text in the trace strip. It can't run script or reach anything else. Events that claim the
  service `victim` are taken only from the victim bot's fixed address `10.68.0.14`, and only for a
  variant whose Demo has a `victim-bot` fence.
- **The victim bot runs attacker-written JavaScript.** It is headless Chromium on `nordvik` that
  opens the shop's pages (and so the payloads a demo planted) signed in as a seeded user. Its
  answers to the presenter are untrusted: capped (by Content-Length and while streaming), checked
  for shape and shown as text.
- Requests from the presenter's browser, which also has the targets' pages open on other
  `127.0.0.1` ports (same site, different origin).
- **Cookies of other local apps.** Every port on `127.0.0.1` shares the browser's cookie jar, so
  cookies another local app sets for `127.0.0.1` are sent to the Nordvik targets too, where a demo
  payload could read them. Present from a dedicated browser profile used only for the lab. Giving
  the targets their own host names (`*.nordvik.localhost`) is decided before the lessons that steal
  cookies with XSS.
- Lesson content (`content/**`) is trusted: it comes from this repository only.
- **Two messages change a page in the Victim pane: `nordvik:fill` and `nordvik:highlight`.** `nordvik:fill`: the
  guided presentation types a lesson's payload. `frame.js`, the same file in the shop, the portal, the intranet, Fjordpost Mail and
  the attacker's pages, accepts it only from `window.parent` with `event.origin` equal to the page's
  `data-presenter-origin`, and fills only the visible, enabled, editable text field the message names,
  looked up with `getElementsByName` (never a selector, never script), with a value of at most 4096
  characters; a `submit` presses that field's own form's button with `requestSubmit`, so the form's own
  checks run. Its answers (`nordvik:filling`, `nordvik:filled`, `nordvik:fill-refused` with one fixed
  reason) are untrusted on the presenter side: they are accepted only from that frame and its current
  origin, checked for shape and id, and the presenter shows its own sentence, never text from the frame.
  The presenter posts with the frame's exact current origin as `targetOrigin`, never `"*"`. A
  `nordvik:fill-stop` from the same sender (the guide closed mid-step) ends a typing run: no further
  keys and no submit. The stage types at a person's pace through two more fields, both bounded in
  `frame.js`: `delays` (one wait per code point of the value, the first at most 3000 ms, each other at most
  1000 ms, at most 120 000 ms in all) and `submitDelay` (the wait before the button, at most 3000 ms); any
  other value is refused as `bad-message`, so no message can keep a page typing for long.
- **`nordvik:highlight`** (the guided stage marks the text the room should notice after a step) has the same sender
  rules as `nordvik:fill`: only from `window.parent` at the page's `data-presenter-origin`, the presenter posting to
  the frame's exact current origin. Its `text` is text only, 1 to 120 characters with no control character (else
  `bad-message`), matched literally within one visible text node, never in a script, style, field, option or title.
  A node that is exactly the text (trimmed) is preferred over an earlier match inside a longer node; either way
  the match is wrapped in one `mark` made with `createElement` and `textContent`, so the lesson's text never becomes
  markup; the mark is styled through the CSSOM (no `style` attribute, so no target's `style-src` is loosened) and
  pulsed with `mark.animate`; only the frame's own window scrolls to it (`scrollTo`, never `scrollIntoView`, which
  could scroll the presenter's page). The answer is the mark's rect or one fixed reason (`not-found`), checked for
  shape and id on the presenter side, which takes no text back from the frame. It changes only the frame's own page,
  and a page script (an XSS payload) can see or forge nothing it could not already: it can already read and change
  its own page, and the presenter accepts nothing from it but a rect, which only moves the decorative pointer.
  Accepted: `frame.js` runs deferred, so a lesson's injected script (an XSS payload on the same page)
  runs first and can change `data-presenter-origin` or put an earlier input of the same name on the
  page. It gains nothing it doesn't already have: the gateway's `frame-ancestors` lets only the
  presenter frame the targets, and a fill carries only the lesson's own public text. Since D1 the presenter
  can also type into Fjordpost Mail's sign-in (a lesson's `victim` fence after a `victim-mail` one: the
  mailbox password, a published demo value), by the same rules.
- **A page in the Victim pane can hand the presenter HTML: `nordvik:snapshot`** (the guided stage's
  "Back shows the step as it was"). At the end of each Victim step the presenter asks the page, by the
  same sender rules as `nordvik:fill`, for a still; `frame.js` answers with the page serialised in a narrow
  grammar (an allowlist of tags, attributes and computed style properties; no script, event handler, link
  or other URL, frame, object, image or form action; no SVG paint with a `url(`; at most 512 KiB). The still
  shows the step **as it was** (owner): a text field and a textarea keep what was typed, which is the lesson's
  own payload on the projector; a masked field (`type=password`, the targets' `.masked`, CSS text security)
  becomes one bullet per character and its value never leaves the page; a button keeps its label; a hidden or
  other input keeps no value. That markup is
  **hostile**: a lesson may have XSS'd the page, and any script on it can post its own answer. So the
  presenter never repairs or trusts it. `POST /api/snapshot` (the presenter's exact `Origin`, JSON, the page
  load's own id, a known lesson and step) accepts only frame.js's exact grammar (`presenter/src/snapshot.ts`: allowed tags properly
  nested, allowed attributes once each in order, text with only `&amp; &lt; &gt; &quot;`, style values with
  no `url(`, escape, comment or the like, UTF-8 size capped) and refuses anything else whole. Stills live
  in memory only, under a random 192-bit id, one per page load and step (the newest wins, so two presenter
  tabs keep their own), at most 48, cleared by that page's own Reset (whatever its outcome; the Reset names the page's id, so another tab keeps its stills), never logged. `GET /api/snapshot/<id>` answers only a same-origin frame (`Sec-Fetch-Site:
  same-origin`, `Sec-Fetch-Dest: iframe`; anything else 403), with `Content-Security-Policy: sandbox;
  default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`,
  `Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-origin`, into an `<iframe sandbox="">`
  (no allow flags); an id it no longer has gets a 404 page served the same way ("no longer available"). The
  presenter's own `frame-src` lists only that path of its origin, and the presenter
  never inserts the markup into its own page. The terminal's still is `GET /api/terminal/screen` (the
  same same-origin rule, `Sec-Fetch-Dest: empty`): keys.py's read-only `tmux capture-pane -p -e`, its last
  64 KiB, which the client parses into text runs with class names from a fixed set (`client/ansi.ts`: only
  SGR is read, every other escape sequence and control character is dropped) and writes with
  `textContent`. Accepted: Fetch Metadata is a browser guard, so the attacker box (on `front`, which reaches the
  presenter's public app) can forge those headers and read `/api/terminal/screen` and `/api/snapshot/<id>`; it is
  operator-controlled and already sees its own terminal and the Victim pane's pages. A typed terminal command answers only once the pane's foreground command is the shell again
  (keys.py polls `#{pane_current_command}`, at most 90 s, then `200 {"running": true}`: the stage counts the step as done and says to press Ctrl+C before the
  next command, and the next type run is refused "still running" until the shell is back), so the still holds the output and a replay never types into a program that is still
  reading keys (John, sqlmap). Each type run carries the page's run id and its stop names it, so an `Esc` that
  reaches the keys service before the type request still keeps that run from typing. Accepted: a still can show whatever an XSS put on the page (text and allowed styles, as the
  live page showed it a moment before), and a page's script can make its own step's still a different
  picture, up to 512 KiB of inert markup in a script-less, opaque-origin frame. A still is the room's own
  demo; it carries nothing the live pane didn't show, and a typed text field's value now reaches the
  presenter's memory (never a masked field's).
- **The presenter window's channel** (`BroadcastChannel("owasptop10.presenter")`, `client/presenter-channel.ts`) links
  a lesson page and the presenter window (`/presenter-window`). A `BroadcastChannel` reaches only same-origin
  documents in the same browser, so only the presenter's own pages (`http://127.0.0.1:<PRESENTER_PORT>`) can join it:
  the targets, the attacker's pages and Fjordpost Mail are other origins, and the stage's stills are served into
  `<iframe sandbox="">` with a `sandbox` CSP, so they are opaque origins and can't join it either. There is no
  network, server state or API behind it, and neither side keeps a reference to the other: the opener sets the new
  window's `opener` to null at once, and the window sets its own to null as it starts (not the `noopener` feature,
  which would make every `W` open another window). Three message types, each validated by `parseChannelMessage` before anything reads it: a
  plain object with exactly the type's own keys (an own `__proto__` key or any extra key refuses it), `v: 1`, page
  ids in `PAGE_FORM`, a lesson id `^[a-z0-9-]{1,64}$`, bounded integers and known names. `hello` (the window asks
  pages for their state), `state` (a page's position: its page id, lesson id, step, mode, the stage's index, part,
  status and busy flag; **never lesson text**) and `command` (`next`, `back` or `replay`, addressed `to` one page id).
  A page acts on a command only when it is addressed to its own id and its stage is open, and hands it to the
  stage's own handlers (the Next button's, the Back button's and `Shift+R`'s), so a command can do nothing a
  presenter's key press couldn't: a step that is running ignores it, and `replay` only opens Reset's confirmation on
  the lesson page, which must be confirmed there. Every text the window shows comes from the server's view of a
  lesson id it already has in its index (the window reloads itself onto that lesson, the id built with
  `URLSearchParams`); from the channel it writes only counts, times and an index title, with `textContent`. The
  speaker's notes (`notes-*`) are rendered only on `/presenter-window` and never cross the channel or reach a lesson
  page.
- **An imported agenda file** (the Agenda page's Import, `parseAgendaFile` in `client/agenda-model.ts`) is
  untrusted text from the presenter's disk. It is refused whole on any error: over 16 384 bytes (checked before it is
  read), not JSON, a wrong `format` or `version`, any key but the known ones (top level or per lesson, `__proto__`
  included), a name over 80 characters or with a control character, 1 to 40 lessons only, a lesson id the lesson
  index doesn't have, a lesson twice, or a mode that is unknown, repeated or not the lesson's. What it keeps is only
  known lesson ids, their modes and the name, and the page writes them with `textContent`. The agenda in
  `localStorage` is read the same strict way (an unknown lesson id is dropped and named; anything else invalid reads
  as an empty agenda). The lesson facts it needs come from a hidden lesson index the server renders from the trusted
  catalog (`<ol hidden data-lesson-index>`), so the agenda adds no API.
- **The automatic Reset before a `reset-before` lesson** uses the existing `POST /api/reset` with the lesson's
  variant scope and the presenter's exact `Origin`, as the Reset button does; the agenda adds no endpoint, and a
  second move while one runs sends nothing.
- **The lesson index's `data-places` and the stored agenda grouping** are read the same strict way: each place must
  match `CATEGORY_ID`, duplicates are dropped and at most 8 kept; the grouping in `localStorage` is a lab id looked up in
  a `Map` (the old `2021` / `2025` mapped, anything else, `__proto__` included, is the first lab), every access in a
  `try`. Both only pick which server-rendered text is shown.
- **The API Security lab's two target APIs** (vulnerable on purpose where the lesson says so) bound their input in
  every mode: the SMS request is JSON of at most 1 KiB with exactly a `customer` name (`^[a-z0-9._-]{1,64}$`), anything
  else a 400 JSON error, never the HTML error page; the client address is cut to 64 characters once, and the policy
  counts that stored value; the background texts are bounded (8 sending, 64 waiting per mode), and a request that
  finds every place taken is a 503 before anything is recorded, the same for every name; a code-shaped secret never
  reaches the password check, and failed code tries are capped at 10 an hour per customer and mode. The shadow API's ids are `^\d{1,6}$`, every API path answers
  JSON (a JSON 404 and 500 under `api/`), and its PDF is built from database rows with every PDF string escaped and
  any character outside printable ASCII replaced, each line cut to 80 characters.
- **What the attacker pushes to Nordvik Git (the CI/CD lab) is untrusted everywhere it goes**: the forge treats it as
  data (bounded, parsed before git, no hooks), the builder runs its pipeline steps under A08's bounds (the accepted
  path, below under Trust boundaries), and the intranet shows commit subjects, branch names, pipeline logs and audit
  lines escaped, and a deployed release only after its sanitiser and under its own CSP.

### Trust boundaries

Ten Docker networks, all but `edge` `internal: true` (no internet, no route to the host):

| Network | Subnet | Members |
| --- | --- | --- |
| `edge` | Docker default | `gateway` only. Its ports are published on `127.0.0.1`. |
| `front` | `10.67.0.0/24` | `gateway`, `presenter` (public app, `10.67.0.10:8080`), `attacker` (ttyd `:7681` and the keys service `:7001`, both on `10.67.0.20` only) |
| `nordvik` | `10.68.0.0/24` | the targets and their databases, `victim` (`10.68.0.14:7002`), `mail` (`10.68.0.15:8025`), `storage` (A05, `10.68.0.16:9000`, no published port), `converter` (A06, `10.68.0.17:4100`, no published port, only with the `a06` profile), the A08 services (only with the `a08` profile, no published ports): `vendors` (`10.68.0.18:80`; also the API Security lab's SMS provider, for the portal only), `registry` (`10.68.0.19`, its uplink requests only; it listens on `build`), `prefs` (`10.68.0.21:4300`) and `agent` (`10.68.0.22`), the CI/CD lab's git server `forge` (`10.68.0.23:3000`, git and the deploy API, only with the `cicd` profile, no published port), `attacker` (collector `10.68.0.20:8000`), `gateway`, `presenter` (trace intake only, `10.68.0.10:8079`) |
| `control` | `10.66.0.0/24` | `presenter` and `resetter` (`10.66.0.20:7000`) only |
| `backend` (A10) | `10.69.0.0/24` | `fetcher` (`10.69.0.10:4000`), `portal` (`10.69.0.12`, joined but not listening there), `ops` (`10.69.0.20:80`, alias `admin.nordvik.internal`), `redis` (`10.69.0.21:6379`, alias `cache.nordvik.internal`) |
| `imds` (A10) | `169.254.169.0/24` | `fetcher` (`169.254.169.10`) and `metadata` (`169.254.169.254:80`, alias `instance-data`) |
| `internet` (A10) | `198.51.100.0/24` (TEST-NET-2) | `fetcher` (`.10`), `attacker` (`.20`, the "public server": a second collector listener `:8000`) and `partner` (`.80`, the stand-in internet) |
| `build` (A08) | `10.70.0.0/24` | `builder` (`10.70.0.10:4200`), `intranet` (`10.70.0.13`, joined for IT's Deploy page and the CI/CD lab's IT pages), `registry` (`10.70.0.20:4873`) and `forge` (`10.70.0.23:3000`, the CI/CD lab's git server: its API and archives, only with the `cicd` profile) only |
| `oplog` (A09) | `10.72.0.0/24` | `logstore` (`10.72.0.10:4500`, only with the `a09` profile) and `intranet` (`10.72.0.13`, joined so Fixed can ship its log lines) only |
| `ai` (LLM lab) | `10.73.0.0/24` | `llm` (`10.73.0.10:8080`, only with the `ai` profile), `shop` (`10.73.0.11`), `portal` (`10.73.0.12`, joined but not listening there) and `intranet` (`10.73.0.13`), each joined to ask the model; no one else |

The nine internal networks are created with `com.docker.network.bridge.inhibit_ipv4`: the Docker
host gets no address on their bridges. `internal: true` alone removes the route beyond the subnet,
but not the bridge's own gateway address, so without it a container could still connect to any
service listening on the host (on Linux, or the Docker Desktop VM). The runtime containment test
checks both a listener on the test machine and one in the Docker host's network namespace.

- **Browser → gateway.** The gateway is the only container with published ports. On **every** port
  (the presenter 8080, the targets 8081 to 8083, the terminal 8090, the collector 8091 and Fjordpost Mail
  8092) it requires
  `Host: 127.0.0.1:<port>` against DNS rebinding and refuses requests another site starts
  (`Sec-Fetch-Site: cross-site`). DNS rebinding of the target ports is not accepted: a rebinding
  page or any other site can't drive the vulnerable targets. The one exception is on the presenter
  port: a top-level navigation to a document (`Sec-Fetch-Mode: navigate` with
  `Sec-Fetch-Dest: document`, a followed link) is let through, because framing is still stopped by
  `frame-ancestors 'none'` and state-changing POSTs by the Origin check. The target and terminal
  ports refuse even links. The presenter, terminal, collector and mail ports also refuse clients from
  `nordvik` and `control`. The terminal port refuses any WebSocket `Origin` other than its own, and sends
  `Content-Security-Policy: frame-ancestors http://127.0.0.1:<PRESENTER_PORT>` on every answer:
  inside a frame the terminal's WebSocket carries the terminal's own Origin, so only
  frame-ancestors stops another page from framing the live shell (clickjacking).
- **The collector's framing exception (A01).** The collector's port (8091) sends `frame-ancestors 'none'`
  everywhere except two paths, `/csrf/` and `/phish/` (the attacker's CSRF decoys and the phishing
  look-alike), which send `frame-ancestors http://127.0.0.1:<PRESENTER_PORT>`: the presenter, and only
  the presenter, shows them in the Victim pane. The presenter's own `frame-src` lists the collector's
  `/csrf/` and `/phish/` paths only, not the whole origin. CSP path matching does not survive a
  redirect, so the gateway's `frame-ancestors` is the second lock: a redirect from one of those paths
  to the Loot page still can't be framed. The victim bot visits these pages as Erik (a seeded portal
  customer) and opens only the pages a lesson names (`csrf/<page>`, a fixed name pattern).
- **The callbacks page, a third framed path (owner decision D2).** `GET /loot/oob/<mode>` (mode
  `vulnerable`, `naive` or `fixed`, nothing after it) shows the last 20 out-of-band callbacks of that mode
  (the collector's `/oob/<mode>/` lines: time, method, path, caller, `Authorization`, `User-Agent`) as a
  table in the Victim pane, so a blind SSRF lesson shows its proof without the terminal. It is its own
  prefix on purpose: the gateway's location is `~ ^/loot/oob/(vulnerable|naive|fixed)$`, anchored at both
  ends, and the presenter's `frame-src` lists `/loot/oob/` only, never `/loot/`, so the Loot page (`/`),
  the log and any other path keep `frame-ancestors 'none'` (a stack test walks the near misses: `/loot/`,
  a trailing slash, extra path, upper case, `%2e%2e` and `../`). The page is attacker-controlled data
  shown to the room: every value is HTML-escaped, its CSP is `default-src 'none'; script-src 'self';
  style-src 'unsafe-inline'` (its one script is the shared `frame.js`, for the address bar and the guided
  stage's stills; no inline script can run), it is read from the log with an anchored pattern (a line
  that doesn't parse is skipped; an /oob/ path is logged with its whitespace percent-encoded, so no path can fake
  the caller, User-Agent or Authorization columns), it is not logged itself, and the public listener on the stand-in
  internet answers 404 there, so an SSRF can't read it. No victim bot action may open it.
- **Command injection on the intranet.** The intranet's command injection lessons run shell commands
  and PHP code as `www-data` in a read-only container with `cap_drop: [ALL]`, `no-new-privileges` and
  `tmpfs` scratch, on `nordvik` only (no internet, no host route). `ping` has no setuid bit or file
  capability: it uses unprivileged ICMP datagram sockets, so no capability was added for it. Because
  the attacker picks the commands, the container is also bounded: 256 MB of memory, 128 processes and
  16 MB on each `tmpfs` mount, so a fork bomb, a memory hog or a filled `/tmp` stays inside it. A
  payload can reach the other `nordvik` containers and the attacker's collector, as the lessons intend,
  and nothing else.
- **The `mail` service (A07).** Fjordpost Mail is a mail catcher on `nordvik` only, published only through the
  gateway (next item), hardened like a target (read-only, every capability dropped, `no-new-privileges`, user `node`, 128 MB,
  64 processes, resettable). It accepts mail by source address: `POST /api/messages` only from
  `MAIL_SENDERS` (the portal, `10.68.0.12`), so any other `nordvik` container gets a 403. The portal mails
  only a customer's stored address, never one a request names, so it is not a relay. Each customer reads
  their own mailbox after a sign-in with its own demo password (fake values, known to the lessons); sessions
  and messages are capped and live in memory, and Reset empties them. The source address is the only
  check, as for the trace intake. The attacker box has `NET_RAW`, so it could in principle forge the
  portal's address; accepted, because the box is operator-controlled and mail here only feeds the lessons.
- **Fjordpost Mail in the Victim pane (D1, owner-approved).** A deliberate widening of the published surface
  (one more port): the gateway publishes the mail catcher on `127.0.0.1:<MAIL_PORT>` (default 8092), for the
  presenter's browser only, so a lesson's `victim-mail` fence can open a customer's mailbox in the Victim
  pane. The port has the same rules as the others (the `Host` check, no `Sec-Fetch-Site: cross-site`, no
  `nordvik` or `control` source) and proxies only to the literal `10.68.0.15:8025`. Only the presenter may
  frame it: the gateway sends `frame-ancestors http://127.0.0.1:<PRESENTER_PORT>` on every answer, and the
  app sends the same in its own CSP (`default-src 'none'; script-src 'self'; style-src 'self'; form-action
  'self'; base-uri 'none'`); the presenter's `frame-src` adds exactly the mail origin. The attacker box
  still reads the mail directly on `nordvik`, never through the gateway (its `nordvik` source is refused
  there). Posting mail is unchanged: through 8092 the source is the gateway's address, so `POST
  /api/messages` answers 403. The sign-in and sign-out refuse a request whose `Origin` is present and not
  the mail's own (`MAIL_PUBLIC_ORIGIN`), because every `127.0.0.1` port is the same site; a request with no
  `Origin` (the attacker box's curl) is taken. Two side effects, both accepted as part of D1: the Victim
  address bar takes a `nordvik:location` from the mail origin for any path on it (the mail app is not per
  mode, so the `/v/<variant>/<mode>/` rule of the targets doesn't apply; reports are still checked for
  origin, shape and length and shown as text, and the targets' rule is unchanged); and the presenter can
  type into the mail sign-in (see `nordvik:fill` above).
- **Fjordpost Mail links every web address (A04, owner decision O2).** A message's `http://` and `https://` URLs (up to
  whitespace, a quote or `<`, at most 2000 characters) become links, as in a real mail client, so a poisoned reset
  link looks like one; before, only the portal's own URLs were. No other scheme is linked (no `javascript:`, no
  `data:`), and the `html` tag escapes the `href` and the text (`test/unit/mail-linkify.test.ts`). Only the portal
  sends mail, so a message's text is one of the portal's own templates with the link
  the lesson's mode built. A plain click in the presenter's Victim frame on a link to a host or path the presenter's
  `frame-src` does not list loads nothing: the frame shows the browser's refusal (and the collector's `/oob/` answers
  `frame-ancestors 'none'` as well). The listed ones (the three targets, the portal among them, so the genuine reset
  link opens; Fjordpost Mail; the collector's `/csrf/`, `/phish/` and `/loot/oob/`) load in the frame as any link
  does. The frame's sandbox has `allow-popups`,
  though, so a modifier-click or a middle-click opens the link in a new top-level tab, which carries the frame's sandbox
  but no `frame-src`: it loads whatever the link names. For a poisoned link that is the collector's `/oob/`, which logs
  the token exactly as the bot's click does (checked by hand in Chromium through Playwright, 2026-12-07: a
  Cmd-click and a middle-click opened `http://127.0.0.1:8091/oob/vulnerable/…` in a new tab, the Callbacks page
  showed its token, and a plain click left the frame on Chromium's error page). Only the presenter writes the header
  that makes such a link, from the attacker box, so this is the lesson's own effect reached by another click, not a
  way out of the lab. The victim bot follows a poisoned link only under its URL rule (next item).
- **The reset lesson's direct path to the portal (A04 `reset-host-poisoning`).** The gateway refuses any `Host` but
  its own, so the lesson's `curl` goes from the attacker box to the portal's `nordvik` address (`10.68.0.12:3000`), as
  A07's and A08's server-side fences do, and sets `X-Forwarded-Host` there. No path changed: the attacker box was
  already on `nordvik`. The gateway passes a client's `X-Forwarded-Host` on unchanged, but a browser can't set it, and
  only the A04 variant's Vulnerable and Naive modes read it; every other portal page builds its links from
  configuration (`PORTAL_ORIGIN`).
- **Attacker pages that set cookies and fetch sessions (A07).** The collector's fixation pages set a
  session cookie for a target path in the victim's browser (ports don't isolate cookies) and a page can
  fetch a session id from a target for the attacker. Both serve the lessons only: the pages are the
  collector's own files, framed only by the presenter, and the victim bot opens only a page a lesson names, or (A04
  `erik-opens-reset-mail`, A09 `erik-opens-reset-link`) the link in Erik's newest reset mail. The URL is parsed (the
  userinfo before an `@` is never taken for the host, and `..` or `%2e%2e` are resolved before the path is read) and
  allowed only on the portal's `127.0.0.1` origin under the action's own lesson's `/v/<lesson>/<mode>/` for the run's
  mode (`RESET_LESSONS` in `victim/src/actions.ts`: `reset-host-poisoning` for A04's action, `secrets-in-logs` for
  A09's; so never another lesson's portal page, such as `token-in-localstorage`'s help page, a DOM XSS on purpose), or,
  for A04's action only, on the collector's with a path under `/oob/` (never its loot pages `/`, `/log.txt`, `/loot/…`,
  nor its redirecting `/phish/` and `/csrf/` pages); a run that names a reset action for another lesson is refused
  before it starts; anything else ends the run with "the link leaves the lab" before the click. While the link opens, every
  request of the run's browser context (the mail page, and any popup or other page, which is closed as it opens) goes
  through a route that applies the same rule before sending it, with one addition for a page's subresources only (not a
  page load): the portal's `/static/` stylesheet, script and font. The route fetches each request without following
  redirects: a 3xx answer is aborted, so a redirect's target is never requested, and the run fails. WebSockets are
  refused. The final URL is checked again.
- **The bot runs a model's reply as the admin (LLM05 `chat-reply-xss`).** `admin-reviews-chats` signs the portal's
  admin in to the lesson's back office and opens Chat review, whose Vulnerable and Naive modes insert Fjord's replies as
  markup on purpose. It runs only for that lesson (`CHAT_REVIEW_LESSON`; another variant is refused before the run
  starts). From the review on, every request of the run's context goes through the same kind of route (parsed URL, no
  redirect followed, popups closed, WebSockets refused) with the action's own rule: the portal's `127.0.0.1` origin
  under `/v/chat-reply-xss/<mode>/` for the run's mode, the portal's `/static/` as a subresource only, and the
  collector's `/oob/<mode>/` as a subresource only (the payload's beacon); never the collector's loot pages, log or
  redirecting pages, and never another lesson's or mode's portal page. The customer's own Help page always shows the
  reply as text.
- **The CORS attacker pages (A05 `cors-reflect-origin`).** Every attacker page gets the collector's `PAGE_CSP`
  (no `connect-src`). The two CORS pages, and only they, get `PAGE_CSP` plus `connect-src 'self' <portal origin>`
  (`page_csp` in `collector.py`): their script reads the portal's account API with Erik's cookie and beacons the
  answer to the collector's own `/oob/`. That is the attacker page's own policy; the presenter's CSP and the gateway
  are unchanged, and the pages are still framed only by the presenter.
- **The fetch worker and the three A10 networks.** The A10 lessons make a server fetch what the attacker
  asks, so the worker (`fetcher`, "Nordvik's fetch worker") is built so that its reach is the lesson and
  nothing else. It is on `backend`, `imds` and `internet` only and never on `nordvik`, `front`, `control`
  or `edge`: the attacker box and the presenter's trace intake (`10.68.0.10:8079`) are on `nordvik`, and
  Docker cannot filter by destination without `NET_ADMIN`, so topology is the only tool. The worker
  therefore posts no trace events: it returns its trace lines in each answer, and the portal posts them
  (the portal's `fetch` and `note` events). Its API listens on `10.69.0.10:4000` and answers the portal's
  address only (`FETCHER_CLIENTS`); its status page is on `127.0.0.1:4001` inside the container, which is the
  lessons' loopback target. It has no volume, no Docker socket and no host path; it is hardened like a target
  (read-only, `cap_drop: [ALL]`, `no-new-privileges`, user `node`, 256 MB, 64 processes, resettable).
  The new networks are `internal: true` with `inhibit_ipv4`, like the others; `169.254.169.254` is a real
  address on its own link-local bridge (not an alias and not a NAT rule), so the host's own metadata route,
  on a cloud runner, is never involved. The `internet` network uses TEST-NET-2, so none of its addresses
  can collide with a real one.
- **No routing, no IPv6.** IPv4 forwarding is off (`net.ipv4.ip_forward: "0"`) on every container on more
  than one network (attacker, fetcher, gateway, portal and presenter), so none of them can be used as a
  router between networks (the attacker reaching `backend` through the portal, say). A generic static test
  and a runtime test enforce it for every multi-homed service. No network enables IPv6.
- **The portal is on `backend` but does not listen there** (`PORTAL_BIND`: its `nordvik` address and
  loopback), so nothing the worker can reach opens the portal's pages. The port-scan lesson therefore finds
  Ops `10.69.0.20:80`, the worker `10.69.0.10:4000` and Redis `10.69.0.21:6379`, not the portal.
- **The portal's lab CA (A02).** `portal.nordvik.example` (`PORTAL_TLS_BIND`, :80 and :443 on its `nordvik`
  address) uses a certificate from a lab CA made in a discarded build stage of `targets/portal/Dockerfile`: the
  CA key is in no shipped layer. It does persist in the host's Docker build cache, and the stage is cached, so
  the CA and the 397-day leaf are renewed only by `docker compose build --no-cache portal`. The CA is a lab
  stand-in for a device's trust store, trusted only by the victim bot; never import it anywhere else.
  The bot fetches it over plain HTTP straight from the portal's fixed `nordvik` address, never through the
  Wi-Fi proxy; the attacker box has no effective raw-socket capability, so it cannot spoof that address.
  The CA key is never in the repo (`*.pem` and `*.key` are gitignored and a test asserts that `git ls-files`
  lists none), and the leaf key is `0400`, owned by `node`.
- **The hotel Wi-Fi proxy (A02).** `attacker/wifi.py` listens on the attacker's `nordvik` address (`WIFI_BIND`, port
  3128; no default, never a wildcard) and is the one place Erik's Wi-Fi traffic can be read: a Docker bridge
  delivers frames only to their addressee, ARP spoofing would need IP forwarding (off), and the attacker's shell
  has no effective `NET_RAW`, so a real sniffer cannot run (real `tcpdump` is an owner decision that would widen
  containment, so it is not built). The proxy accepts connections from the victim bot (`10.68.0.14`) only and
  forwards only to `portal.nordvik.example` ports 80 and 443, after checking that the name resolves to exactly the
  portal's `nordvik` address; anything else gets a 403 and a line on stderr. It never terminates TLS and holds no
  certificate or key (HTTPS is an opaque tunnel, so the capture has ciphertext only). Bounds: 8 connections, a 10 s
  idle timeout, a 64 KiB request head, one request per connection, a capture capped at 4 MiB (cut to its last
  1 MiB). It is a lab proxy for one lesson, not a general relay: nothing outside `nordvik` is reachable
  through it, and the capture holds only Erik's demo password and demo cookie.
  **A08 (`unsigned-update`) adds one client and one rule, nothing else.** Erik's desktop agent (`WIFI_AGENT`,
  `10.68.0.22`) is the second client. Only its plain-HTTP `GET`s of exactly the six feed URLs
  (`http://portal.nordvik.example/v/unsigned-update/<mode>/downloads/{latest.json,nordvik-desktop-<x.y.z>.tar.gz}`)
  can be answered from a file the attacker put in `/tmp/wifi/swap/<mode>/` (`wifi-swap.py`): a regular file, opened
  without following a symlink at any step, at most 1 MiB, written in the last 10 minutes. The victim's requests,
  every other URL and every `CONNECT` are relayed untouched, and still no TLS is terminated. The agent holds at most
  3 of the 8 connections, and its traffic goes to its own capture (`/tmp/wifi/agent.log`), never the victim's.
- **The victim's run-time trust in the lab CA (A02, owner decision O3).** Before each Wi-Fi run the victim bot
  fetches the CA certificate from the portal over plain HTTP (`http://10.68.0.12:3000/__tls/ca.crt`) and trusts it
  in a throwaway NSS database for that run only; the other runs, and the other containers, trust nothing of it.
  Semgrep flags the plain-HTTP fetch (`react-insecure-request`); it carries a `nosemgrep` with its reason and a
  waiver in `.claude-standards`: only the attacker box could tamper with the path, and it cannot spoof the
  portal's address (no effective `NET_RAW` or `NET_ADMIN`, asserted by the A10 runtime test), and the CA is
  trusted by nothing else.
- **Intentional XSS in a Fixed mode (A02, owner decision O2).** `token-in-localstorage` keeps the help page's
  DOM XSS (`a02/help.ts`, `public/a02/help.js`, marked VULNERABLE ON PURPOSE) in all three modes: it is the
  vector, not the lesson. Fixed's claim is only that the token cannot leave the browser (an `HttpOnly;
  SameSite=Strict` cookie); the Recap says an XSS can still act inside the open page. It is reachable only
  through the lab's own pages.
- **A03's SQL injection is mounted in the hashing lessons' Fixed modes too (A02, owner decision O4).** The
  `md5-unsalted` and `sha1-static-salt` lessons start from a dump taken with A03's Vulnerable UNION search,
  which is mounted at `search` in all three modes of both variants (imported, not copied), so the stolen rows
  show in the shop's own results table. The rows are the demo accounts' hashes in the `nordvik_a02` schema,
  scoped by `<variant>/<mode>`; Fixed's rows are argon2id over a pepper that exists only in the shop's memory.
- **The use-cookie stash (A02).** The collector's `POST /use-cookie/<variant>/<mode>` accepts only the attacker's
  own address (`10.68.0.20`; any other source gets a 403 and nothing is stored), a body of at most 1024
  characters matching `^[A-Za-z0-9._~+/=%-]+$`, and a variant from a fixed list; it keeps one value per variant and mode in
  memory for 10 minutes and never logs it. `GET /phish/use-cookie-<variant>/<mode>` is under `/phish/`, so the existing
  framing rule (only the presenter may frame it) is unchanged, and a static test asserts that the gateway
  and the presenter's CSP did not change. The cookie it sets is `HttpOnly; SameSite=Lax` on the lesson's own
  path; for `random-share-link` it sets nothing and redirects to the mode's `share/<token>`. Four A03 and A07 lessons
  use it too (`nosqli-login-bypass` and `xss-cookie-theft` on the **shop's** origin, `session-logout` and
  `mfa-code-brute-force` on the portal's): the page then redirects to the shop's `127.0.0.1` port, the same
  port-agnostic cookie mechanism as the fixation pages, and the Club's cookie is set on its own sub-path
  (`<mode>/club`) so it replaces the one the Club sets. `session-logout` sets two cookies (the session and the
  remember-me token), each stashed on its own with its `<name>=` prefix, which names the cookie; any other name is a 400.
  Nothing in the gateway, the frame sources or the frame ancestors changed.
- **The stand-ins.** `ops` (Nordvik Ops, no sign-in on purpose: it trusts the network), `metadata` (IMDSv1
  style, fake role credentials) and `partner` (the third parties' sites, one container routing by `Host`) are
  hardened like targets, have no published port and are resettable. Partner's logs of deliveries and
  imports and its log reset are on loopback only (`/__log/*`, a 404 on its network address), so the attacker
  on `internet` cannot read the importer's API key without an SSRF. Partner's `/out?url=` is an open
  redirect on purpose (the `ssrf-redirect` lesson), a third party's flaw.
- **The attacker's reach on `internet`.** The attacker box joins `internet` (`198.51.100.20`) as the
  lesson's public server, never `backend` or `imds`. The collector's second listener there answers `/oob/`
  only, so the loot page and everything else stay on the `nordvik` listener: an SSRF cannot read what the
  collector holds. From `internet` the attacker can reach the worker's own address and partner, and nothing
  else; the worker's API answers the portal only.
- **Redis.** The cache is on `backend` only, with no password (as many internal caches have), a
  read-only config and its data on `tmpfs`, no persistence. Its ACL
  (`user default on nopass ~* &* +@all -@dangerous -@scripting`) removes `CONFIG`, `MODULE`, `DEBUG`,
  `REPLICAOF`, `SAVE`, `KEYS`, `FLUSHALL`, `SHUTDOWN`, `MIGRATE` and Lua, and protected configs, `DEBUG` and
  modules are off, so the gopher lesson reads a secret and writes the portal's service notice but cannot
  write a file, load a module or run code; a stack test proves `CONFIG SET` answers `-NOPERM`. The classic
  next steps are named in the lesson as what an unhardened Redis allows and are not built.
- **The fetch worker's curl and its bounds.** In the Vulnerable and Naive modes the worker runs `curl` on an
  attacker's URL, so every call has the lab's bounds: no `.curlrc` (`-q`), the URL only as `--url <value>`,
  `--globoff`, 5 s in all and 1 s to connect, 5 redirects, 1 MiB of output (the child is killed past it), at
  most 4 curls at once and 32 queued (then 503), URLs over 2048 characters or with control characters
  refused, and curl gets the worker's environment through an allowlist (`curlEnv`), so no proxy or TLS
  variable gets in. Config and `--next` options in a mode's arguments are refused. These bounds are the lab's,
  not part of any lesson's fix. `file://` and `gopher://` read the worker's own files and talk to Redis, as
  the lessons intend; the worker holds only compose values and fake `DEMO-...-NOT-REAL` secrets.
- **Fixed's policy and the documentation ranges.** Every Fixed mode runs through one hop loop (`safeFetch`):
  3 hops, the default port only, one time budget that includes the wait for a slot, a lower-cased allowlist
  of host names, every answer of a lookup checked and the first allowed one pinned; on a redirect to another
  origin the caller's headers and body are dropped. The guard blocks every range the plan listed, and also
  every documentation range except TEST-NET-2 (`198.51.100.0/24`): `192.0.2.0/24`, `203.0.113.0/24` and
  `2001:db8::/32` are refused too, which is stricter than the plan. TEST-NET-2 stays open because the lab's
  stand-in internet lives in it. That is a trade-off of this lab: a production list follows the IANA
  special-purpose registry and blocks all of them. A host-level egress proxy would be the real second layer
  and needs `NET_ADMIN` on a gateway container, which this stack does not grant (docs/backlog.md).
- **Gateway → upstreams.** nginx proxies only to literal fixed addresses (presenter `10.67.0.10`,
  shop `10.68.0.11`, portal `10.68.0.12`, intranet `10.68.0.13`, attacker `10.67.0.20`) and has no
  resolver, so it never looks a name up: the gateway is the one container on the non-internal
  `edge` network, and a target name looked up while that target restarts could otherwise go to
  outside DNS. The containment test checks every `proxy_pass` against the Compose addresses.
- **Targets → databases.** The shop's MySQL and the Nordvik Club's MongoDB (`mongo`, for the NoSQL
  injection lesson) and the portal's PostgreSQL sit on `nordvik` only, with dynamic addresses and
  no published ports. Each runs as its image's own user (uid 999) on a read-only root with its data
  on `tmpfs`, no capabilities and `no-new-privileges`, and is restarted (and so reseeded) before
  its app on Reset. MongoDB requires authentication from the network: the shop logs in as a
  `readWrite` user of the `club` database only; the root user exists for the image's first-run seed.
  All their passwords are fake demo values.
- **The portal's database role.** The portal connects only as its own `portal` role; it has no
  superuser connection and the Postgres superuser password is not in its environment. The plain
  portal (sign-in, invoices, back office, password reset) is ordinary, safe code at `/app`. A
  password reset ends every session of that customer, and code requests are capped at three unused
  codes per customer in 15 minutes (each code allows five attempts), with the same reply either way.
  For the A01 lessons the `portal` role may also update a customer's role and password hash, an
  invoice's status, the account settings and the sharing rows. That widening is lab data only (fake
  customers, fake IBANs); the role still can't rename a customer, change an amount or delete settings.
- **The reporting role `portal_reports` (A05 `verbose-errors`).** The lesson's debug page hands out its URL on
  purpose, and the attacker reads open invoices with `psql` from the attacker box: like every database on `nordvik`,
  Postgres is reachable from there (the lesson says a database should not be reachable from where users are). The
  role is read-only: `SELECT` on named columns of `customers` and `invoices` only (no password hash, no `public_id`),
  no `TEMP` (revoked from `PUBLIC`), at most 10 connections (the search's own pool takes 3) and a 5 s statement timeout; a stack test tries the
  escalation paths (writes, other tables, functions, `COPY … PROGRAM`, role changes) and each is refused. Its
  password is a fake value (`DEMO-REPORTS-DB-PASSWORD-NOT-REAL`).
- **Storage (A05).** The `storage` stand-in is on `nordvik` only, publishes no port and is hardened like a target
  (read-only root, no capabilities, `no-new-privileges`, user `node`, 96 MB, 32 processes, an 8 KiB request head).
  It has no write API (PUT, DELETE and POST are 405 in every mode, signed or not) and holds no state. The shop reaches
  it through its CDN path at a literal address (`STORAGE_URL`), whose answers carry `default-src 'none'; sandbox`
  and `frame-ancestors` the presenter, so an SVG label in the Victim pane runs nothing; the attacker box reaches it
  as `storage:9000` with the AWS CLI and a fake account of its own. Its `/healthz` answers on loopback only.
- **Apache includes (A05 `exposed-git`).** The intranet's `zz-nordvik.conf` includes only
  `/var/www/src/variants/exposed-git/*.conf`, the lesson's three mode files; a static test asserts no other variant
  folder holds a `.conf`, so a lesson can't change the web server's configuration elsewhere. The handbook's git
  history and backup archive are built in discarded image stages and contain only fake content.
- **Old components (A06).** The four A06 lessons run genuinely old releases on purpose: lodash 4.17.4 and 4.17.10
  (portal), jQuery 1.8.3 and 3.4.1 (shop, in the visitor's browser), GNU Bash 4.3 unpatched and with patches 001 to
  026 (intranet) and ImageMagick 7.1.0-49 (converter). Each is fetched in a discarded build stage and checked against
  a committed `SHA256SUMS` (lodash: a lockfile per mode with `integrity`), so a build gets exactly the bytes that were
  reviewed; only the built file is copied into the image (no compiler or `curl` is added to a final image), and none is
  in the presenter. `.claude-standards` lists each with its CVEs.
- **The old Bash binaries (A06 `shellshock-cgi`).** `/opt/bash-4.3.0/bin/bash` and `/opt/bash-4.3.26/bin/bash` are
  root-owned, `0555`, not on `PATH`, and named only by the shebangs of two CGI scripts; `/bin/bash` and `/bin/sh` stay
  the base image's (Bash 5.2 and dash), so no other intranet lesson, PHP's `shell_exec` included, runs on an old shell
  (a static test and a stack test). Apache runs them as `www-data` through `mod_cgi` for exactly three URLs
  (Debian's `/cgi-bin/` alias is disabled, a stack test walks the near misses) with `CGIScriptTimeout 10`. A payload's
  command therefore has what the A03 command injection lessons have: `www-data` in the read-only intranet, no
  capabilities, 256 MB and 128 processes, `nordvik` only. mod_cgi kills only the script's shell at the timeout, so a
  command it started can run on until it ends or the intranet is reset (docs/backlog.md).
- **The lodash children (A06 `lodash-pollution`).** Prototype pollution changes every object of a process, so each
  mode's lodash runs in a child process of its own (`child.ts`, `127.0.0.1:3201` to `3203`, loopback only), proxied
  by the portal (16 KiB bodies, no redirects followed). A child runs under Node's permission model with
  `--permission --allow-fs-read=/app --allow-fs-read=/opt/lodash/<mode>` and nothing else: no writes, no child
  processes, no workers (the child exits at start if it has any of them), and a narrowed environment (the `DB_*`
  values, `TRACE_ENDPOINT`, `PRESENTER_ORIGIN`, `PORTAL_ORIGIN`, `MAIL_URL`, `NODE_ENV` and its mode; no reporting URL,
  no fetcher or Redis URL, no TLS paths). The portal's own prototype and the other modes stay clean (a stack test).
  **Node's permission model does not restrict the network**: a child can open connections like the portal can, to
  Postgres, the mail service, the portal's loopback-only test hooks (`/__test/…`) and its sibling children's ports.
  Reaching those needs code execution in the child, which pollution alone does not give: the lesson's payloads only
  add properties to `Object.prototype`, and the code that reads them is the portal's own. A supervisor respawns a
  child that exits or misses three health pings (at most five restarts a minute), and Reset restarts the portal, which
  clears any pollution.
- **The converter (A06 `imagemagick-file-read`).** `converter` (`targets/converter`) is on `nordvik` only at
  `10.68.0.17:4100`, publishes no port, and runs only with the `a06` profile. It is hardened like a target (read-only,
  `cap_drop: [ALL]`, `no-new-privileges`, user `node`, 192 MB, 32 processes, `/tmp` 16 MB) and is not on `backend`.
  `POST /convert/<mode>` answers `CONVERTER_CLIENTS` (`10.68.0.12`, the portal) only and is a 403 for anyone else,
  the attacker box included (a stack test); `GET /healthz` and `GET /version/<mode>` say only `ok` or the version.
  Every conversion is bounded in every mode: a `policy.xml` with the PNG coder only and no delegates, `checkPng`
  before ImageMagick runs (512 KiB, 1024×1024, 64 chunks, valid CRCs), `execFile` with no shell and a fixed
  environment, a job folder of its own removed afterwards, a 5 s SIGKILL timeout, a 1 MiB output cap and two jobs at
  once (eight queued, then 503). What a Vulnerable or Naive upload reads is the converter's own files: it has no
  mounts, no secrets (its `media-store.ini` holds fake `DEMO-…-NOT-REAL` values) and holds no state, so it is in no
  `resetWith` and "Reset everything" does not restart it (docs/backlog.md).
- **The advisory snapshot is data, not code.** `/opt/advisories/snapshot.json` in the attacker image (read-only,
  `0444`) holds version ranges, CVE ids, short summaries and the regular expressions `vulncheck.py` uses to find a
  version in a page; the tool reads it with `json` and runs no code from it. `vulncheck.py` fetches only from the
  three lab targets' `nordvik` addresses (no redirects followed, no proxy, 512 KiB and 5 s per file, at most 10
  scripts) and prints text.
- **A08's services and what their payloads reach.** Five services run only with the `a08` profile, each hardened like
  a target (read-only root, `tmpfs` `/tmp`, `cap_drop: [ALL]`, `no-new-privileges`, user `node`, memory and process
  limits, no published port, a healthcheck), and no core service depends on one. Three of them run attacker-chosen
  code in their Vulnerable and Naive modes, on purpose, and are bounded rather than trusted. Every lesson payload runs
  only a fixed command set (`id`, `hostname`, a directory listing) and reports once (R9).
  - **`prefs`** (deserialization, `nordvik` `10.68.0.21:4300`): `POST /read/<mode>` answers the portal (`10.68.0.12`)
    only, 8 KiB of text. Each read runs in a child process of its own under Node's permission model
    (`--allow-fs-read` of the app and the vendored package only, child processes allowed so the payload's `id` can run;
    the child exits at start if it can write files or start workers), with an environment of `PATH` and `HOME` (and
    Node's own `NODE_OPTIONS` for its children), in a process group SIGKILLed at 3 s and again once the child ends;
    two reads at once, eight queued, then 503; the server runs with `--disable-sigusr1`, so no inspector can be
    opened. **A payload's code reaches `nordvik`**, like the intranet's command injection lessons: every target, the
    attacker's collector and the trace intake (which validates what it gets). The service holds no secret and no
    state. **Residual:** a payload that starts a process in a new session (`setsid`, or Node's `detached`) leaves the
    group, so the 3 s kill does not reach it; it runs on as `node` until it ends or Reset restarts the service,
    inside the 32-process limit and the read-only root. The service closes the read's pipes at the timeout and
    shortly after the child exits, so such a process can't keep a read slot busy.
  - **`builder`** (dependency confusion, `build` `10.70.0.10:4200` only): `POST /build/<mode>` answers the intranet's
    `build` address (`10.70.0.13`) only. One build at a time, a fresh folder, each step in its own process group with an
    environment of `PATH`, `HOME`, `npm_config_cache` and the fake `DEPLOY_TOKEN=DEMO-DEPLOY-TOKEN-NOT-REAL`, 60 s for
    the whole build (then its group is SIGKILLed and its pipes closed), the group killed again after each step, a
    256 KiB log, the folder removed afterwards; `--disable-sigusr1`. A package's install script runs as `node` and, on
    `build`, **reaches the internal registry (`10.70.0.20:4873`), the intranet (`10.70.0.13:8080`, the Deploy page's
    own host) and the builder's own loopback listener** (`127.0.0.1:4200`: `/healthz` and the test hook
    `POST /__test/slow-build`, a 60 s `sleep`, and `POST /__test/escape-build`, a `setsid sleep` for the sweep); nothing on `nordvik`, `backend` or the host (`a08-containment`
    asserts it). **Through the intranet it reaches `nordvik` too**: the intranet's own command injection lessons (A03,
    Vulnerable and Naive, on purpose) run a command on the intranet, which is on `nordvik`, so a build's script can use
    them as a pivot. That is the reach those lessons already give anyone with the intranet's address; accepted.
    **The process sweep** ends what a build leaves: before each build starts and after it ends, the server (its
    container's PID 1, so every orphan is re-parented to it) first SIGSTOPs every live process in its own tree, so a
    fork loop can't outrun it, then SIGKILLs them, also one an install script started in a new session (`setsid`,
    Node's `detached`), so nothing of one build runs into the next build's folder, Fixed's included. What
    `docker exec` starts (the healthcheck) is outside that tree and spared. **It fails closed:** when a last read
    still finds a live process of the tree, the build is refused (`503`, "Reset the intranet to restart it") until
    Reset restarts the builder.
    A killed orphan stays a zombie (Node reaps only its own children), one pid of the 128 each, until Reset restarts
    the builder.
  - **`registry`** (Verdaccio, `registry`): listens on `build` (`10.70.0.20:4873`) only, so nothing on `nordvik`
    reaches it; on `nordvik` (`10.68.0.19`) it only makes its uplink requests to the public npm stand-in. Nobody can
    publish to it (no user, registration off); its storage is seeded in the image and copied to `tmpfs` at start, so a
    Reset drops whatever it cached. IPv4 forwarding is off on it, on the intranet and on the CI/CD lab's `forge`, the
    containers on both `build` and `nordvik`.
  - **`agent`** (Nordvik Desktop on Erik's laptop, update integrity, `nordvik` `10.68.0.22`): its network address answers
    `/healthz` only; its reset and test hooks are on loopback. An update's `install.sh` runs detached with `PATH` and
    `HOME`, 10 s (then its group is SIGKILLed), 4 KiB of output kept. It runs **as `node`, the agent's own user**, so a
    hostile package can signal or kill the agent itself (Reset restarts it), and **the three modes share that user
    and `/tmp`**, so the agent runs **one install at a time across the three modes, between two process sweeps**
    (the same sweep as the builder's: every live process of the agent's tree, a `setsid` one included, is SIGSTOPped
    and then SIGKILLed before and after each install; when one is still left, no install runs and the update fails
    with a line saying so, until Reset restarts the agent). Nothing a Vulnerable or Naive `install.sh` starts outlives its install, so it
    can't change Fixed's folder (a stack test leaves a writer in a new session and checks Fixed's install is
    Nordvik's own). A killed orphan stays a zombie, one pid of the 32 each, until Reset. It reaches `nordvik` like
    the other payloads.
    **The heartbeat's device tokens are fake values in the repository** (`DEMO-DEVICE-TOKEN-<MODE>-NOT-REAL`), and
    the portal can't check the source (heartbeats arrive from the Wi-Fi proxy's address), so anyone on `nordvik` who
    reads them can post a fake report to Erik's Devices page: lesson integrity only. **Trust anchors:** the agent
    fetches the lab CA and Nordvik's public release key directly from the portal (`http://10.68.0.12:3000`) once at
    start and pins them (owner decision O1, docs/backlog.md), so a portal rebuild that makes a new CA or key needs an
    agent restart. Fixed checks the manifest's Ed25519 signature with that key and talks TLS to the lab CA only.
    **The release's private signing key exists only in a discarded build stage** of `targets/portal/Dockerfile`, like
    the lab CA's key: the image ships the public key, the signed manifest and the package (a stack test finds no
    private key in the portal image beyond the TLS leaf key).
  - **`vendors`** (the third parties' stand-in, `nordvik` `10.68.0.18:80`): the CDN accepts a `PUT` of the six
    Fjordpay paths with a fake deploy key (`DEMO-FJORDPAY-CDN-KEY-NOT-REAL`, the lesson's premise) from the attacker
    box only (`CDN_UPLOADERS`, `10.68.0.20`; code a payload runs elsewhere on `nordvik` gets a 403), and the npm stand-in
    a publish with a fake token; both are in memory, bounded (64 KiB per CDN file; 10 packages, 10 versions, 256 KiB
    per tarball) and reset on loopback only. A swapped `checkout.js` runs in the Victim pane's shop page, which is the
    lesson; it beacons to the collector on `127.0.0.1:8091` and nowhere else (no third-party origin exists).
    **Its third host, Fjordtext's SMS API** (`api.fjordtext.example`, the API Security lab's `sms-cost-amplification`),
    answers only `SMS_CLIENTS` (`10.68.0.12`, the portal): any other source, the attacker box included, gets a 403
    before the key is looked at, and the portal also needs a fake key (`DEMO-FJORDTEXT-KEY-NOT-REAL`, compared in
    constant time). It sends nothing anywhere: a "text" is a 201 receipt, and it keeps only the send times of the last
    10 minutes per mode, **no number and no message text**, so the sign-in code is never stored outside the portal (and
    never in a trace event, a unit test checks); a strict body (2 KiB, a `+46` number, 1 to 160 characters) and a cap
    of 500 texts per mode in any 10 minutes bound it. It has no read API: the portal's Messaging costs bills from the
    portal's own receipts. The attacker reaches it only through the portal's sign-in API, which is the lesson. The
    portal reaches it at its literal address with the Host named (no new network alias, port or network); `vendors`
    restarts with the shop's and the intranet's Reset, not the portal's.
  - **The sweep covers the builder and the agent, not `prefs`.** `prefs` runs two reads at once, so a sweep after one
    would kill the other; its new-session residual (above) stays, bounded by its 32 processes, the read-only root and
    Reset, and it holds no state a later Fixed read uses.
- **Nordvik Ops · Logs (A09) is an unauthenticated target page that shows log text.** Each A09 lesson's target serves
  its viewer at `ops/logs` under the mode, with no sign-in (IT's tools on the office network, as the intranet's other
  pages; the lessons say who can read it). What it shows is untrusted: lines and alerts hold attacker-chosen text (a
  search, a staff ID, a host), so the TypeScript page escapes every value with `@nordvik/ops-log`'s own escaper and the
  PHP page with `nordvik_e`; the log text sits in one `<pre>` as text, so a logged `<img src=x onerror=…>` is shown, not
  run (unit and stack tests). The page's only script is `frame.js`; it is light only, `Cache-Control: no-store`, and
  framed only in the sandboxed Victim frame. The presenter never renders log text itself (stills go through the
  snapshot grammar unchanged, the trace strip is `textContent`). The store is bounded: only the fifteen A09 scopes,
  500 lines and 50 alerts each, a line of at most 2048 bytes; the plumbing escapes control characters, and only
  `log-injection`'s Vulnerable and Naive mode files write a line unescaped, which is that lesson's flaw. The
  intranet's files live in `/tmp/ops/` as `www-data`, the user every intranet command injection runs as: that is the
  `logs-deleted-after-rce` lesson. The shop's and the portal's `POST /__test/a09/ops-log/reset` (empties the
  process's ops log) and the log store's `POST /__reset` answer on loopback only, like A04's hooks.
- **The log store (A09) is append-only and out of the attacker's reach.** `logstore` runs only with the `a09` profile
  on its own internal network `oplog` (`inhibit_ipv4`), whose only other member is the intranet; it is not on
  `nordvik`, so the attacker box can't connect to it (a runtime test tries, and checks the attacker's route table).
  It answers `POST` and `GET /lines/<variant>/<mode>` from `LOGSTORE_CLIENTS` (`10.72.0.13`, the intranet's `oplog`
  address) only, for `logs-deleted-after-rce`'s three scopes only, with no delete and no overwrite (any other method
  405), an 8 KiB body, a line of at most 2048 bytes without control or line-separator characters, and 500 lines and 50
  alerts per scope in memory; hardened like a target (read-only root, `cap_drop: [ALL]`, `no-new-privileges`, user
  `node`, 64m, 32 pids, no published port). IPv4 forwarding stays off on the intranet, which is on `nordvik`,
  `build` and `oplog`. **Residual (accepted):** the store can't tell modes apart, because its one client is the
  intranet. Code execution in any intranet lesson (A03's command injection, this lesson's Vulnerable or Naive) can
  therefore append lines to any of the three scopes, Fixed's included, with any `seq`, and raise a false "The local
  log lost lines" alert there, until the intranet's Reset restarts the store. It can never delete or change a stored
  line, and the lesson's fixed command set never does this.
- **The language model (the LLM lab) is out of the attacker's reach.** `llm` (llama.cpp's server with
  Qwen2.5-1.5B-Instruct, both pinned, CPU only) runs only with the `ai` profile on its own internal network `ai`
  (`inhibit_ipv4`), whose other members are the shop, the portal and the intranet; it is not on `nordvik`, so the
  attacker box can't connect to it (a runtime test tries, and checks the attacker's route table). llama.cpp's server
  has no API key and allows every origin, so no target exposes a pass-through: each calls it through one bounded client
  (`packages/llm-client`, `targets/intranet/src/llm.php`: temperature 0, `max_tokens` at most 400, a 16 KiB body, a
  30 s deadline whose abort closes the connection, one request in flight per process with eight waiting, the reply cut
  at 4 KiB), and each lesson's mode decides what goes into the prompt. It is hardened like a target (read-only root,
  `cap_drop: [ALL]`, `no-new-privileges`, user `65534:65534`, 2 GiB, 64 pids, no published port) and holds no state.
  The presenter probes it through the portal's `/ai-health` (`LLM_URL`'s `/health` only, 1 s). IPv4 forwarding is
  off on the shop, the portal and the intranet. **Residual (accepted, like the log store's):** code execution on the
  intranet (A03's command injection, A06's shellshock) or on any target that joins `ai` can send the model any request
  directly and hold its one slot until the generation ends (the server's own `-n 400` caps any request at 400 tokens,
  but its queue is unbounded, so a loop keeps it busy); the model holds no secret and no state, `cpus: 4` keeps it from
  taking the host, `--no-slots` turns off the slots endpoint, and a restart (`docker compose --profile ai restart llm`)
  frees it.
- **Nordvik Git (the CI/CD lab) has two faces, and takes the attacker's pushes.** `forge` (Node 24 and Debian's git)
  runs only with the `cicd` profile, on `nordvik` and `build` with IPv4 forwarding off, hardened like a target
  (read-only root, `cap_drop: [ALL]`, `no-new-privileges`, user `node`, 192m, 64 pids, a 64m `/tmp`, no published
  port). Each face is a separate listener and router; everything else is a 404 on each.
  - **The `nordvik` face (`10.68.0.23:3000`) is for anyone on `nordvik`, the attacker box included**: git's smart HTTP
    (clone and push, never the dumb protocol) and **Nordvik's deploy API**, `POST /api/<lesson>/<mode>/deploy`. Every
    git request needs one of the lesson's demo accounts (HTTP Basic, decided by the mode file; fake passwords in no
    wordlist, fake `DEMO-…-NOT-REAL` tokens). A push is bounded before git sees it: at most 256 KiB on the wire (a
    gzip body is inflated with the same cap), its ref commands read before the pack (at most 20, branches and tags with
    plain names only, no push certificate; anything git would read differently is refused), each ref asked of the
    mode's policy, and a refusal answered by the forge itself without running git; one push at a time per repository,
    a repository of at most 4 MiB, at most 20 refs, and all repositories together at most 40 MiB of the 64m `/tmp` (a
    push that could pass it is refused). Accepted pushes go to `git http-backend` with an environment of
    `PATH`, the project root, `GIT_HTTP_EXPORT_ALL`, `REMOTE_USER` and the CGI variables only. Every git process gets
    `core.hooksPath=/dev/null` (no server-side hook exists or runs), `core.bigFileThreshold=1m` and `pack.threads=1` on
    its command line, runs in its own process group killed at 10 s or past its output cap, and at most 6 run at once
    (16 requests more may wait; then a 503 "Nordvik Git is busy"). `receive.fsckObjects` is in each seed repository's
    own config, which git reads with it. The pipeline logs of every repository together are at most 16 MiB (the oldest
    runs go first), so the in-memory stores stay well inside the 192m. **Pushed content is data on the forge**: it never runs
    there. The deploy API takes JSON of at most 1 KiB with exactly `{"ref"}` and a Bearer token, which the mode decides;
    the tokens are drawn at random per lesson and mode at every forge start (`DEMO-DEPLOY-<LESSON>-<MODE>-<16 hex>-NOT-REAL`,
    compared in constant time, given to the stack tests only by a loopback hook), so a token leaked in one mode deploys
    nothing in another, and a wrong one is a 401. A deploy publishes only the mode's own repository's `site/` (`.html`
    and `.css` only, at most 64 files and 64 KiB).
  - **The `build` face (`10.70.0.23:3000`)** serves a read-only JSON API (`GET` only: refs, pull requests, pipelines and
    their logs, the audit log, the release) to `FORGE_API_CLIENTS` (`10.70.0.13`, the intranet) only, and commit
    archives (`git archive`, at most 512 KiB, no symlink or submodule) to `FORGE_ARCHIVE_CLIENTS` (`10.70.0.10`, the
    builder) only, and only with a **single-use ticket** the forge issues for one run of one commit of one lesson mode
    and revokes when that run is answered; any other archive request is a 403. The attacker box has no route to
    `build` (a runtime test checks the route table and connects to `10.70.0.23` and `10.70.0.10`).
  - **Attacker bytes reach the builder, as in dependency confusion (accepted: the design's containment call, docs/superpowers/specs/2026-12-15-cicd-lab-design.md).** A pushed pipeline file or
    test script is the CI/CD lessons' payload: the forge asks the builder to run its steps (`POST /run`, which answers
    the forge's `build` address `10.70.0.23` only, JSON of at most 16 KiB, at most 10 steps of at most 512 bytes), and
    the builder unpacks the archive with a strict tar reader (regular files and folders only: no link, device, FIFO,
    absolute path, `.` or `..` segment, duplicate entry or unknown pax key; files created `O_EXCL|O_NOFOLLOW` in a fresh
    folder) and runs the steps under its existing bounds (60 s, 256 KiB of log, one build at a time, the process sweep
    before and after). A step therefore has the reach an install script has in `dependency-confusion` (the `builder`
    bullet above): the registry, the intranet and the builder's own loopback on `build`, and `nordvik` only through the
    intranet's command injection lessons. On the forge's `build` face a step gets a 403 everywhere (its run's archive
    ticket is spent before any step runs).
  - **Where the host kernel allows it, a build step can read the build server's memory (accepted, ruling SR-1).** Steps
    run as the build server's own user (`node`; the server is PID 1), so `/proc/1/mem` opens for them unless the
    host's Yama `ptrace_scope` is 1 or more (Docker Desktop and CI hosts differ). The server's heap may still hold an
    earlier run's secret values, so a step could find another lesson's or mode's `DEPLOY_TOKEN` there. Those are fake
    lesson tokens, random per forge start, which deploy only their own mode's status page: the same kind of value a
    `dependency-confusion` install script reads from its own environment. A stack test
    (`test/stack/forge-pipelines.test.ts`) tries it on the stack host and reports which applies.
  - **Secret values travel from the forge to the builder on every run.** The forge holds the CI/CD secrets
    (`DEPLOY_TOKEN`, the lesson's deploy token) and sends the values the mode's `secretsFor` names with each `/run`, in
    plain HTTP on the internal `build` network; the builder keeps none and gives a run's steps only the sent values
    (with `PATH`, `HOME` and `npm_config_cache`; reserved names such as `PATH`, `LD_*`, `NODE_OPTIONS` or `GIT_*` are
    refused). The stored log masks each sent value's exact text as `***`, as real CI does, and only its exact text:
    an encoded copy gets through, which is `poisoned-pipeline`'s lesson. The values are lesson tokens, random per start.
  - **The test-only variant `forge-selftest` is a standing pipeline on `nordvik` (accepted).** The stack tests' own
    policy (in no catalog) is served on the `nordvik` face like a lesson, with its password in the repository and every
    push but one branch allowed, its `main` builds get its `DEPLOY_TOKEN`, and it deploys from `main`. So anyone on
    `nordvik` can run steps on the builder through it and change its Service status page, which no lesson shows. That
    is the reach every CI/CD lesson's Vulnerable mode already gives; Reset puts it back.
  - **Code execution on the intranet can read the forge's API (accepted).** The intranet is the API's one client, so a
    command run there (A03's command injection, A06's shellshock) reads every lesson mode's refs, pull requests,
    pipeline logs (secrets masked), audit log and release: what the IT pages already show to anyone on the office
    network. It can't push, deploy or fetch an archive through the `build` face, and the builder's `/run` refuses it.
  - **Service status renders a pushed release.** The intranet sanitises the release's HTML to a narrow allowlist
    (rebuilt from the DOM, never serialised: no script, handler, style attribute, form, embedded content or URL but a
    same-page anchor, ids prefixed), strips `url()`, `@import`, backslashes and `<` from its CSS, and serves the page
    under its own CSP (`default-src 'none'`, script only by a per-response nonce for `frame.js`, only the intranet's own
    style and font, `img-src data:`, `base-uri 'none'`, `form-action 'none'`, framed by the presenter only); Apache's
    own header is skipped on exactly that path. **Residual (accepted):** a release's CSS may restyle the intranet's own
    chrome on that page (it loads and runs nothing); a defaced page is the lessons' payoff.
  - **Reset**: the intranet's Reset restarts the forge (`resetsWith`), which copies the seed repositories again, empties
    the pull requests, pipelines, releases and audit lines, and draws new deploy tokens; its loopback `POST /__reset`
    and `GET /__test/deploy-token/…` answer on `127.0.0.1` only.
- **Old packages (A08).** node-serialize 0.0.4 (CVE-2017-5941, never fixed) is installed with `npm ci
  --ignore-scripts` from `targets/prefs/vendor/` (lockfile integrity) in a discarded stage, read-only at
  `/opt/prefs-vendor`, and loaded only by the Vulnerable and Naive read children; Fixed never loads it.
  `.claude-standards` records the waiver.
- **Targets → presenter.** Targets reach only the trace intake. The presenter's public app listens on
  `front`, which no target joins.
- **Presenter page → presenter API.** Reset and Send to terminal require the presenter's exact
  `Origin` and a JSON body, so a target page in another tab or frame can't trigger them. The
  presenter's pages send `Referrer-Policy: same-origin`: under `no-referrer`, browsers that follow
  the Fetch spec send `Origin: null` on POSTs, which the check would refuse.
- **Victim frame → presenter window.** The Victim frame is sandboxed with
  `allow-scripts allow-forms allow-same-origin allow-popups` and no top-navigation token, so a
  target page can't navigate the presenter away. `allow-same-origin` keeps the target's own origin
  (its cookies work); it is another origin than the presenter's, so it gives no access to it.
- **Presenter → resetter → Docker socket.** The resetter has the only Docker socket mount and one
  endpoint (`POST /reset`, on `control`). It restarts only containers labelled
  `nordvik.resettable=true` **and** belonging to its own Compose project, checked in the Engine
  query and again on each result, and runs as a non-root user with the socket's group. It checks at
  startup and in its healthcheck that it can use the socket, so a wrong group fails visibly.
- **Presenter → victim bot.** The bot's API (`10.68.0.14:7002`, no published port) answers `POST /run`
  only when the connection comes from the presenter's `nordvik` address `10.68.0.10`, and
  `GET /healthz` from there or from itself; everything else is a 403. A run is a JSON body of at
  most 4 KB naming one known action (the contract in `packages/trace/src/victim.ts`), a variant id
  and a mode; the presenter takes only a fence *index* from its page, never a URL or an action. One
  run at a time (409 while busy), 20 s per run, each in a fresh browser context that is closed
  afterwards. Inside the container, loopback forwarders map `127.0.0.1:<SHOP_PORT>` to the shop and
  `127.0.0.1:<PORTAL_PORT>` to the portal, `127.0.0.1:<INTRANET_PORT>` to the intranet, `127.0.0.1:<COLLECTOR_PORT>` to the
  collector and `127.0.0.1:<MAIL_PORT>` to Fjordpost Mail (A04: Erik reads his own mailbox, whose sign-in takes only the
  mail's public origin), so the bot uses the same URLs as the presenter's browser; nothing else is forwarded. The bot
  was already on `nordvik`, where it could reach the mail service directly. One action makes a real mouse click (A05 `erik-plays-attacker-game`, clickjacking): it
  opens only Erik's prize pages on the collector for the run's mode (a literal pattern, never the build views), clicks
  the bait's centre once and logs the frame's final URL; a click cannot reach a page the run did not open.
- **Presenter → attacker keys service.** Send to terminal only types validated text into the
  terminal (no control characters, so no Enter); the presenter runs it by pressing Enter. The guided
  stage's **type mode** (`POST /api/terminal/send` with `type: true`) types key by key and presses Enter
  itself, so it is the one way the presenter runs a command for you: it is allowed only for a text equal to
  the `attacker-terminal` command of a lesson in the catalog (the lessons are trusted, repository content;
  any other text is a 400 and nothing is typed), needs the presenter's exact `Origin` like every state-changing
  call, is refused with 409 while another send or type runs, and is bounded again by `keys.py` (one line, 4096
  characters, no control characters, the whole run within about 10.4 s, text never logged). `{ "stop": true }`
  ends a run before its Enter. A type run that finds another program in front of the pane's login shell is
  refused with 409 "still running" and types nothing, so a retry never types into a command that is still
  running. On a 409 busy for a type run, the page sends a bare `{ "stop": true }` (exact `Origin`), so a run
  left by a reloaded tab can't hold the terminal. `{ "clear": true }` (exactly that body, exact `Origin`) empties
  the shared pane's prompt line, screen and history before a guided presentation's first terminal step: it types
  no text, takes the same lock (409 busy), and only runs while the pane's login shell is in front (else 409 "still
  running", 502 when tmux can't say), so it never sends keys to a running program. The attacker box can already forge this request (it is operator-controlled, see
  above), so the allowlist adds a bound for the presenter page, not a new power.

### Known costs

- **Any `front` or `nordvik` source can lock out every browser at the shared address (A07 password
  spraying).** The gateway makes every browser request look like one source to the intranet's per-source
  limit, and its target ports 8081 to 8083 have no `deny` for `front` and `nordvik` (8080, 8090, 8091 and
  8092 do). So not only the attacker box (on `front`, `10.67.0.2`) but any container on `nordvik` that reaches
  the gateway (a target, the victim bot, a payload run by the intranet's command injection lessons) can
  send a spray through it, trip that limit and refuse sign-ins from the presenter's own browser until the
  window ends or Reset. Accepted: those sources are the lab's own containers, driven by the presenter's
  lessons, and Reset clears it. Whether ports 8081 to 8083 should refuse `front` and `nordvik` sources,
  like 8080 and 8090 do, is the owner's decision (docs/backlog.md).
- **The intranet's command injection can tamper with the A07 sign-on state (lesson integrity only).** The
  intentional RCE of the A03 command injection lessons runs as `www-data`, the same user as `sso.php`,
  whose state lives in the same container's `/tmp`: the failure counters (`/tmp/nordvik-sso/`), the PHP
  sessions (`/tmp/nordvik-sso-sessions/`). A payload can therefore reset a lockout
  counter, read or forge a session of a session-fixation mode (Fixed included) and read the staff
  accounts' bcrypt hashes (`data/staff-accounts.php`, published demo passwords). This touches only the
  lessons' own demo state in one container, never another container or the host, and Reset (which
  restarts the intranet with a fresh `tmpfs`) clears it. Accepted: separating the users would need a
  second PHP runtime for the A07 pages.

- **The mail session cookie reaches every target port (D1).** `nordvik_mail_session` is set by the mail
  origin with `Path=/` on `127.0.0.1`, and cookies ignore ports, so the browser also sends it to the shop,
  the portal, the intranet and the collector, and a vulnerable target could log it. It is `HttpOnly`, so no
  XSS lesson's script reads it, and it opens only a demo mailbox whose password the lessons publish.
  The other direction holds too: cookies ignore ports, so a page on the collector can toss a
  `nordvik_mail_session` (one the attacker box got by signing in to a mailbox) onto `127.0.0.1` with
  `Path=/`, and the Victim pane then opens a mailbox of the attacker's choosing (session fixation into the
  mail). Low impact: only the five demo mailboxes exist, and their passwords are public. Accepted; giving
  each service its own host name (backlog) would end both.
  In short: `nordvik_mail_session` goes to every lab port on `127.0.0.1` (the presenter, the terminal, the targets
  and the collector alike), because cookies ignore ports; it is `HttpOnly`, and every mailbox holds only fake data.
- **The gopher lesson can write any Redis key (A10 `ssrf-gopher-redis`, Vulnerable and Naive).** The ACL
  allows `SET` and `DEL` on every key, so a payload can put a service notice on another lesson's page
  (Fixed included) or change the seeded `ops:*` keys. Lesson integrity only, inside one `tmpfs`
  container; Reset restarts Redis and the test reset deletes every `notice:*`. Reset before presenting
  another A10 lesson after this one.
- **The file-read lesson on Vulnerable shows host details the worker can read** (`ssrf-file-read`, `file://`
  through curl): `/etc/resolv.conf` (Docker's comment lines: on Docker Desktop a private VM resolver, on a Linux
  host possibly the host's real DNS servers), and the kernel's own files `/proc/version`, `/proc/cpuinfo`,
  `/proc/meminfo`, `/proc/self/mountinfo` and, where the host has them, `/sys/class/dmi/id/*` (vendor, product
  and BIOS version). On Docker Desktop these describe its Linux VM; on a bare-metal Linux host they fingerprint
  the machine (and a cloud host's DMI names the provider). Accepted: this is host fingerprinting only, with no
  credential, key or file of the host in the worker (no volumes, no Docker socket), and the read is the lesson.
  Masking `/sys/class/dmi` with a `tmpfs` was tried: Docker refuses a mount point under the read-only `/sys`
  (docs/backlog.md).
- **Fixed's SMS limits trade availability for cost (API Security lab, CR-3, CR-4).** Fixed's daily budget (20 requests
  for the feature) can be spent by anyone signed out: one address gets 10 in 15 minutes, so it takes two addresses
  for a short while, or one for a few hours; then nobody signs in by text that day (the password sign-in stays open).
  Failed code tries are capped at 10 an hour per customer, so a guesser can keep one customer's code sign-in shut for
  an hour at a time. Both are the lesson's point (a budget bounds the bill, and the Fix text names the trade-off);
  lesson state only. Accepted.
- **The SMS lesson's trace notes tell names apart (API Security lab, T4-F2).** The portal answers every well-formed
  code request alike (202, the same body, the same speed, counted by name whether or not it is a customer's), so the
  API itself doesn't say which names are customers. Its trace note does (`sms: customer=<name> → sent` or `→ no
  number`, and why a text didn't go out: `provider down`, `refused by the provider`, `send queue full`), because the room needs to see it; the presenter's trace stream is readable from the attacker box (the
  accepted operator surface above), so someone reading it there can enumerate the demo customers, all of them fake
  and already named in the lessons. Accepted.

### Top risks

- **A target escapes to the host or the network.** Guarded by the internal networks, loopback-only
  ports, read-only root file systems with `tmpfs` scratch space, `no-new-privileges`, all
  capabilities dropped (only the attacker box gets `NET_RAW`/`NET_ADMIN`, for sniffing on the lab
  network), and non-root users. `test/containment` checks the Compose file on every push and
  `test/stack/containment-runtime.test.ts` checks the running stack.
- **A payload escapes the victim bot's Chromium.** Chromium's own sandbox is off in the `victim`
  container (`--no-sandbox`, Playwright's default). It needs either unprivileged user namespaces
  (`clone(CLONE_NEWUSER)`, which Docker's default seccomp profile denies without `CAP_SYS_ADMIN`)
  or its setuid `chrome-sandbox` helper (which `no-new-privileges` disables). Turning it on would
  mean `seccomp=unconfined`, a custom seccomp profile or `SYS_ADMIN`, and each of those weakens the
  container, which is the real boundary. So a renderer exploit would land in a container locked down
  like a target: read-only root, `tmpfs` `/tmp` and `/home/node`, user `node`, every capability
  dropped, `no-new-privileges`, the default seccomp profile, a 1 GB memory and 512-process limit,
  no published port, and `nordvik` only. From there it reaches what any target reaches (the shop,
  the collector, the trace intake), never `front`, `control`, the host or the internet; the runtime
  containment test checks each of these from inside the container. Chromium writes its shared
  memory to `/tmp` (`--disable-dev-shm-usage`), so no `shm_size` or `ipc` setting is needed. The
  bot holds only the shop's fake seeded passwords.
- **A compromised target reaches the Docker socket.** Only the resetter mounts it, it sits on
  `control` (which targets can't reach) and it does nothing but restart this project's labelled
  containers.
- **Trace or target content becomes script in the presenter.** Server pages escape everything by
  default, the client writes trace rows with `textContent`, lesson Markdown escapes raw HTML, and a
  strict CSP (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`)
  backs that up. Targets are framed on their own origins. The only image a lesson may show is a
  self-hosted SVG diagram under `/img/diagrams/` (any other source stops the presenter at start), loaded as
  `<img>`, which runs no script; the files are served as `image/svg+xml` with `nosniff` and
  `default-src 'none'; sandbox`, and a unit test refuses script, handlers, external references, styles
  and `foreignObject` in them. `img-src` stays `'self' data:`.
- **A target page drives the presenter, or another site drives a target (CSRF, clickjacking,
  rebinding).** Origin checks on every state-changing API, `frame-ancestors 'none'` on the presenter
  and `frame-ancestors` limited to the presenter on the terminal, the sandboxed Victim frame, and
  the gateway's Host, Origin and Sec-Fetch-Site checks on every port.
- **A redirect turns the presenter's health check into a request elsewhere.** Health probes use
  `redirect: "error"`: a target that answers with a redirect counts as not running.
- **The gateway is the one container with a non-internal network.** It runs nginx as an unprivileged
  user, read-only, with every capability dropped, and proxies only to fixed upstream addresses
  without resolving any name. Every base image is pinned by digest.
