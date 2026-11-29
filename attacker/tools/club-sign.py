#!/usr/bin/python3 -I
"""Sign and send a Nordvik Club points request with the signing key found in the app's script.

    club-sign.py --key <key | -> [--jar <jar>] [--reason <text>] [--dry-run] <club base url> <member> <points>

Builds the body {"member":"<member>","points":<points>,"reason":"<reason, default goodwill>"}, signs it
with hex(HMAC-SHA256(key, body)) and POSTs it to <base>api/club/points with the X-Nordvik-Signature header
and the session cookie of <jar> (a Netscape cookie jar, curl -c). Prints the body, the signature and the
response's status and body. --key - reads the key from stdin; --dry-run sends nothing.
"""

import argparse
import hashlib
import hmac
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

# No proxy from the environment: the tools talk to the lab addresses directly.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
TIMEOUT = 15
MAX_RESPONSE = 64 * 1024


def fail(message):
    sys.exit("club-sign.py: %s" % message)


def jar_cookies(path, url):
    """`name=value` pairs of the jar's cookies whose path covers `url`'s path (a Netscape jar, #HttpOnly_ lines included)."""
    wanted = urllib.parse.urlsplit(url).path
    pairs = []
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
    except OSError as e:
        fail("cannot read %s: %s" % (path, e.strerror))
    for line in lines:
        if line.startswith("#HttpOnly_"):
            line = line[len("#HttpOnly_"):]
        elif line.startswith("#") or not line.strip():
            continue
        fields = line.split("\t")
        if len(fields) >= 7 and wanted.startswith(fields[2]):
            pairs.append("%s=%s" % (fields[5], fields[6].strip()))
    return pairs


def main(argv):
    p = argparse.ArgumentParser(prog="club-sign.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--key", required=True)
    p.add_argument("--jar")
    p.add_argument("--reason", default="goodwill")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("base")
    p.add_argument("member")
    p.add_argument("points")
    args = p.parse_args(argv)
    key = sys.stdin.readline().rstrip("\r\n") if args.key == "-" else args.key
    if not key:
        fail("the key is empty")
    if not re.fullmatch(r"[0-9]{1,9}", args.points):
        fail("points must be a whole number, got %r" % args.points)
    parsed = urllib.parse.urlsplit(args.base)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        fail("the club base url must start with http:// or https://")
    body = json.dumps({"member": args.member, "points": int(args.points), "reason": args.reason}, separators=(",", ":"), ensure_ascii=False)
    signature = hmac.new(key.encode(), body.encode(), hashlib.sha256).hexdigest()
    print("body: %s" % body)
    print("signature: %s" % signature)
    if args.dry_run:
        return
    url = args.base.rstrip("/") + "/api/club/points"
    headers = {"Content-Type": "application/json", "X-Nordvik-Signature": signature}
    if args.jar:
        cookies = jar_cookies(args.jar, url)
        if cookies:
            headers["Cookie"] = "; ".join(cookies)
    request = urllib.request.Request(url, data=body.encode(), headers=headers, method="POST")
    try:
        with OPENER.open(request, timeout=TIMEOUT) as res:
            status, text = res.status, res.read(MAX_RESPONSE)
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read(MAX_RESPONSE)
    except (urllib.error.URLError, OSError) as e:
        fail("could not reach %s: %s" % (url, getattr(e, "reason", e)))
    print("status: %d" % status)
    print(text.decode("utf-8", errors="replace").rstrip())


if __name__ == "__main__":
    main(sys.argv[1:])
