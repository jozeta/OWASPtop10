#!/usr/bin/python3 -I
"""Sign in to a lesson's portal page and keep the session in a cookie jar, printing one line.

    portal-login.py <variant>/<mode> <customer> <secret> [--jar <file>] [--remember]

POSTs the fields customer and secret (and remember=on, the "Keep me signed in" box, with --remember) to http://portal:3000/v/<variant>/<mode>/login (the portal's own listener on the
nordvik network; 10.68.0.12:3000 is the same one) and does not follow the redirect. The jar (default ~/<mode>.jar) is a
curl cookie jar: cookies in it are sent, and the ones the answer sets are written back, so curl -b <jar> works
afterwards. Prints "<customer>: <status> -> <path of Location>  (~/<jar>: <cookie names>)". Exit 0 on a 303, else 1.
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
    """The cookies of a curl jar as {name: (value, path, httponly)}; a missing jar is empty."""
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
            cookies[fields[5]] = (fields[6].strip(), fields[2], http_only)
    return cookies


def write_jar(path, cookies):
    lines = ["# Netscape HTTP Cookie File"]
    for name, (value, cpath, http_only) in cookies.items():
        lines.append("%s%s\tFALSE\t%s\tFALSE\t0\t%s\t%s" % ("#HttpOnly_" if http_only else "", HOST, cpath, name, value))
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    except OSError as e:
        fail("cannot write %s: %s" % (path, e.strerror))


def apply_set_cookie(cookies, headers):
    for header in headers:
        try:
            parsed = SimpleCookie(header)
        except CookieError:
            continue
        for name, morsel in parsed.items():
            if morsel["max-age"] == "0" or morsel["expires"].startswith("Thu, 01 Jan 1970"):
                cookies.pop(name, None)
            else:
                cookies[name] = (morsel.value, morsel["path"] or "/", bool(morsel["httponly"]))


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
    if cookies:
        headers["Cookie"] = "; ".join("%s=%s" % (n, v[0]) for n, v in cookies.items())
    conn = http.client.HTTPConnection(HOST, PORT, timeout=TIMEOUT)
    try:
        conn.request("POST", "/v/%s/login" % args.target, body=body, headers=headers)
        res = conn.getresponse()
        res.read(1 << 20)
        apply_set_cookie(cookies, res.msg.get_all("Set-Cookie") or [])
        status, location = res.status, res.getheader("Location") or ""
    except (OSError, http.client.HTTPException) as e:
        fail("could not reach the portal: %s" % e)
    finally:
        conn.close()
    write_jar(jar, cookies)
    landing = urlsplit(urljoin("/v/%s/login" % args.target, location)) if location else None
    where = (landing.path + ("?" + landing.query if landing.query else "")) if landing else "-"
    print("%s: %d -> %s  (%s: %s)" % (args.customer, status, where, shown, ",".join(cookies) or "no cookies"))
    sys.exit(0 if status == 303 else 1)


if __name__ == "__main__":
    main(sys.argv[1:])
