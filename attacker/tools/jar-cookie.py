#!/usr/bin/python3 -I
"""Print one cookie from a curl cookie jar as name=value.

    jar-cookie.py <jar> [<name>]

The name defaults to nordvik_portal_session. curl's #HttpOnly_ lines are read too. A jar shared by several lessons
(portal-login.py keeps one cookie per domain, path and name) can hold the name on several paths: the last one, the
most recently set, is printed (the lesson just signed in). Exit 1 when the jar has no such cookie. Use it where a fence needs the value: -b "$(/opt/tools/jar-cookie.py ~/vulnerable.jar)".
"""

import re
import sys

DEFAULT = "nordvik_portal_session"
NAME = re.compile(r"[A-Za-z0-9_.-]{1,64}")


def main(argv):
    if not 1 <= len(argv) <= 2 or argv[0] in ("-h", "--help"):
        sys.exit("usage: jar-cookie.py <jar> [<name>]")
    jar, name = argv[0], argv[1] if len(argv) == 2 else DEFAULT
    if not NAME.fullmatch(name):
        sys.exit("jar-cookie.py: %r is not a cookie name" % name[:40])
    try:
        with open(jar, encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
    except OSError as e:
        print("jar-cookie.py: cannot read %s: %s" % (jar, e.strerror), file=sys.stderr)
        sys.exit(1)
    found = None
    for line in lines:
        if line.startswith("#HttpOnly_"):
            line = line[len("#HttpOnly_"):]
        elif line.startswith("#") or not line.strip():
            continue
        fields = line.split("\t")
        if len(fields) >= 7 and fields[5] == name:
            found = fields[6].strip()
    if found is not None:
        print("%s=%s" % (name, found))
        return
    print("jar-cookie.py: no %s cookie in %s" % (name, jar), file=sys.stderr)
    sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1:])
