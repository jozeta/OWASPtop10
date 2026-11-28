# Realistic victim: a bright browser window and real post-exploit pages

Status: approved by the owner on 2026-11-28. This amends the
[main design](2026-11-27-owasptop10-design.md).

## Why

The audience has to feel the attack is happening for real. The current demo undercuts that in two
ways:

- the Victim pane is the same colour as the lab: beige in light mode, near-black in dark mode, so
  it looks like the attacker terminal;
- a successful exploit only shows a green "Signed in as admin (admin)" line on the login form. No
  real app does that.

## Goals

1. **The Victim pane is a bright browser window in both themes.**
   - It is a white window with a clear edge and a soft shadow. Its head (title and mode switch) and
     a small address bar showing the frame's real current URL are light too.
   - The Nordvik apps always render light: their dark mode is removed. So the Victim pane is always
     a white web page and the Attacker pane always a black terminal.
2. **The victim app is a real-looking app with more content, in a clean, minimal style.**
   - The shop has a storefront with navigation, a footer and a fuller sign-in page.
   - A successful login redirects as a real app would:
     - the `admin` role goes to a **back office**: "Welcome back, admin" in the top bar, a sidebar
       linking real pages (Dashboard, Orders, Customers), figures and tables from seeded data
       (orders, revenue, customers with emails and roles), and Sign out;
     - other roles go to **My account**: "Welcome back, \<name\>" and their own orders.
   - Every link and button works. No placeholders.
3. **Real sessions.**
   - Signing in sets an `HttpOnly`, `SameSite=Lax` session cookie whose `Path` is the mode's own
     prefix (`/v/<variant>/<mode>/`). Fixed mode never inherits a Vulnerable login.
   - Sessions live in the shop's memory, so a Reset clears them.
4. **The attacker side is realistic too.** The lesson's terminal command becomes two steps:
   1. the injected login answers `303` to `…/admin` and sets a cookie (curl's cookie jar);
   2. fetching `…/admin` with that cookie prints "Welcome back, admin".
5. **The rule for every lesson:** an exploit's result is always a real page or response of the
   target app (redirect, dashboard, data on screen), never a lab-style status message. Tests assert
   that page. This goes into `CLAUDE.md` and applies to every later variant.

## Non-goals

- Back/forward/reload buttons in the address bar. They would be decoration; the address only shows
  the real URL.
- A cart or checkout. Only pages that something links to are built.
- Changing the vulnerability itself or the payloads (`admin' -- -`, `admin' #`).

## Approach

- **Address bar.** The frame is cross-origin, so the presenter can't read its URL. Each Nordvik
  page loads a small static script that calls `parent.postMessage({type: "nordvik:location",
  href}, PRESENTER_ORIGIN)`. The presenter accepts the message only if:
  - `event.source` is the victim frame's window;
  - `event.origin` is the target's origin;
  - `href` is a string under that origin, at most 2048 characters.
  It shows the URL as text. Before any message it shows the frame's `src`.
- **Back office.**
  - The pages, their queries and the session handling are ordinary, safe code. They are not part of
    the lesson's vulnerability: parameterised queries and escaped views.
  - They live in shared shop modules (`session.ts`, `account.ts`), so later shop variants reuse
    them.
  - Each variant's mode router mounts login, admin, account and logout.
- **Seed.** An `orders` table is added to the shop seed: a few dozen orders across the five users.
  More products give the storefront some depth.
- **Considered and rejected:**
  - Keeping the message and styling it bigger: it still isn't a real app.
  - Following redirects in the presenter to show the URL: the presenter can't see cross-origin
    navigations.

## Left to the builder

The exact copy, the accent colour (a Nordvik brand colour different from the lab's fjord blue),
the figures and the layout details, within the minimal style.
