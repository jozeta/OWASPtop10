#!/usr/bin/python3 -I
"""Find known-vulnerable components on a lab page, offline: vulncheck.py <url>

Fetches the page and its same-origin scripts (lab hosts only), runs the snapshot's extractors over them and prints
every component found with the advisories whose range holds its version."""
import json, re, sys, urllib.parse, urllib.request

SNAPSHOT = "/opt/advisories/snapshot.json"
ALLOWED = {"10.68.0.11:3000", "10.68.0.12:3000", "10.68.0.13:8080"}
class Stay(urllib.request.HTTPRedirectHandler):  # a redirect could leave the lab: never follow one
    def redirect_request(self, *a, **k): return None
OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({}), Stay).open

def get(url):
    u = urllib.parse.urlsplit(url)
    if u.scheme != "http" or u.netloc not in ALLOWED:
        sys.exit("vulncheck.py: refusing %s (only the lab's own hosts)" % url[:60])
    try:
        with OPEN(url, timeout=5) as r: return u.path or "/", r.read(512 * 1024).decode("utf-8", "replace"), str(r.headers)
    except OSError as e: sys.exit("vulncheck.py: cannot fetch %s (%s)" % (url[:60], e))

def ver(v): return tuple(int(x) for x in re.split(r"[.-]", v)) + (0,) * 4  # 7.1.0-49 -> (7, 1, 0, 49, 0, 0, 0, 0)

def main(argv):
    if len(argv) != 1: sys.exit("usage: vulncheck.py <url>")
    snap = json.load(open(SNAPSHOT))
    path, page, head = get(argv[0])
    srcs = [urllib.parse.urljoin(argv[0], s) for s in re.findall(r"""<script[^>]+src=["']([^"']+)""", page, re.I)]
    scripts = [s for s in dict.fromkeys(srcs) if urllib.parse.urlsplit(s).netloc == urllib.parse.urlsplit(argv[0]).netloc][:10]
    seen = {}  # (name, version) -> where it was found
    for where, body, headers in [("page", page, head)] + [("script " + p, b, h) for p, b, h in map(get, scripts)]:
        for name, c in snap["components"].items():
            for kind, text in (("body", body), ("header", headers), ("script", where)):
                for rx in c["extractors"][kind]:
                    for m in re.finditer(rx, text, re.M): seen.setdefault((name, m["version"]), where)
    for (name, v), where in seen.items():
        print("%s %s  (%s)" % (name, v, where))
        hits = [(i, x) for x in snap["components"][name]["vulnerabilities"] if ver(x.get("atOrAbove", "0")) <= ver(v) < ver(x["below"]) for i in x["identifiers"]["CVE"]]
        for i, x in hits: print("  %s  %s  fixed in %s  %s" % (i, x["severity"], x["below"], x["summary"]))
        if not hits: print("  no known advisories")
    if not seen: print("no known components found")
    print("advisory snapshot of " + snap["snapshot"])

if __name__ == "__main__":
    main(sys.argv[1:])
