#!/usr/bin/python3 -I
"""Sign in to a lesson's portal page and keep the session in a cookie jar, printing one line.

    portal-login.py <variant>/<mode> <customer> <secret> [--jar <file>] [--remember]

POSTs the fields customer and secret (and remember=on, the "Keep me signed in" box, with --remember) to http://portal:3000/v/<variant>/<mode>/login (the portal's own listener on the
nordvik network; 10.68.0.12:3000 is the same one) and does not follow the redirect. The jar (default ~/<mode>.jar) is a
curl cookie jar, shared by every lesson's sign-in in that mode: like curl, it keeps a cookie per (domain, path, name),
sends only the cookies whose path is a prefix of the request's, and writes back the ones the answer sets, so another
lesson's session survives and curl -b <jar> works afterwards. Prints "<customer>: <status> -> <path of Location>  (~/<jar>: <cookie names>)". Exit 0 on a 303, else 1.
"""

import argparse
import http.client
import os
import re
import sys
from http.cookies import CookieError, SimpleCookie
from urllib.parse import quote, urljoin, urlsplit

HOST, PORT = "portal", 3000  # a lab address only: there is no way to point the tool elsewhere
TARGET = re.compile(r"[a-z0-9-]{1,64}/(vulnerable|naive|fixed)")
FIELD = re.compile(r"[^\x00-\x1f\x7f]{1,256}")
TIMEOUT = 10


def fail(message):
    sys.exit("portal-login.py: %s" % message)


def read_jar(path):
    """The cookies of a curl jar as {(domain, path, name): (value, httponly)}, in the jar's order; a missing jar is empty."""
    cookies = {}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        return cookies
    except OSError as e:
        fail("cannot read %s: %s" % (path, e.strerror))
    for line in lines:
        http_only = line.startswith("#HttpOnly_")
        if http_only:
            line = line[len("#HttpOnly_"):]
        elif line.startswith("#") or not line.strip():
            continue
        fields = line.split("\t")
        if len(fields) >= 7:
            cookies[(fields[0], fields[2], fields[5])] = (fields[6].strip(), http_only)
    return cookies


def write_jar(path, cookies):
    lines = ["# Netscape HTTP Cookie File"]
    for (domain, cpath, name), (value, http_only) in cookies.items():
        lines.append("%s%s\tFALSE\t%s\tFALSE\t0\t%s\t%s" % ("#HttpOnly_" if http_only else "", domain, cpath, name, value))
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    except OSError as e:
        fail("cannot write %s: %s" % (path, e.strerror))


def apply_set_cookie(cookies, headers):
    """The answer's cookies into the jar, on their own (domain, path, name): a set cookie moves to the end (the newest)."""
    for header in headers:
        try:
            parsed = SimpleCookie(header)
        except CookieError:
            continue
        for name, morsel in parsed.items():
            key = (HOST, morsel["path"] or "/", name)
            cookies.pop(key, None)
            if not (morsel["max-age"] == "0" or morsel["expires"].startswith("Thu, 01 Jan 1970")):
                cookies[key] = (morsel.value, bool(morsel["httponly"]))


def path_matches(cookie_path, request_path):
    """RFC 6265 path-match, as curl does it: the same path, or a prefix that ends at a "/"."""
    if request_path == cookie_path:
        return True
    return request_path.startswith(cookie_path) and (cookie_path.endswith("/") or request_path[len(cookie_path)] == "/")


def _sent(cookies, request_path):
    return [(name, value) for (domain, cpath, name), (value, _) in cookies.items() if domain == HOST and path_matches(cpath, request_path)]


def cookie_header(cookies, request_path):
    """The Cookie header for a request to the portal at `request_path` ("" when no cookie goes along)."""
    return "; ".join("%s=%s" % pair for pair in _sent(cookies, request_path))


def cookie_names(cookies, request_path):
    """The names of the cookies a request at `request_path` carries, each once, in the jar's order."""
    return list(dict.fromkeys(name for name, _ in _sent(cookies, request_path)))


def main(argv):
    p = argparse.ArgumentParser(prog="portal-login.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("target", metavar="<variant>/<mode>")
    p.add_argument("customer")
    p.add_argument("secret")
    p.add_argument("--jar", metavar="<file>")
    p.add_argument("--remember", action="store_true", help='tick "Keep me signed in" (remember=on)')
    args = p.parse_args(argv)
    if not TARGET.fullmatch(args.target):
        fail("%r is not <variant>/<mode> (lower-case letters, digits and -, then vulnerable, naive or fixed)" % args.target[:80])
    for what, value in (("customer", args.customer), ("secret", args.secret)):
        if not FIELD.fullmatch(value):
            fail("the %s is empty, too long or has a control character" % what)
    mode = args.target.split("/")[1]
    jar = os.path.expanduser(args.jar or "~/%s.jar" % mode)
    shown = "~/" + os.path.basename(jar) if os.path.dirname(os.path.abspath(jar)) == os.path.expanduser("~") else jar
    cookies = read_jar(jar)
    body = "customer=%s&secret=%s" % (quote(args.customer, safe=""), quote(args.secret, safe="")) + ("&remember=on" if args.remember else "")
    headers = {"Content-Type": "application/x-www-form-urlencoded", "Host": "%s:%d" % (HOST, PORT)}
    login = "/v/%s/login" % args.target
    sent = cookie_header(cookies, login)
    if sent:
        headers["Cookie"] = sent
    conn = http.client.HTTPConnection(HOST, PORT, timeout=TIMEOUT)
    try:
        conn.request("POST", login, body=body, headers=headers)
        res = conn.getresponse()
        res.read(1 << 20)
        apply_set_cookie(cookies, res.msg.get_all("Set-Cookie") or [])
        status, location = res.status, res.getheader("Location") or ""
    except (OSError, http.client.HTTPException) as e:
        fail("could not reach the portal: %s" % e)
    finally:
        conn.close()
    write_jar(jar, cookies)
    landing = urlsplit(urljoin(login, location)) if location else None
    where = (landing.path + ("?" + landing.query if landing.query else "")) if landing else "-"
    # The lesson's own cookies in the jar (other lessons' stay in it, on their own paths).
    print("%s: %d -> %s  (%s: %s)" % (args.customer, status, where, shown, ",".join(cookie_names(cookies, login)) or "no cookies"))
    sys.exit(0 if status == 303 else 1)


if __name__ == "__main__":
    main(sys.argv[1:])
