#!/usr/bin/python3 -I
"""Put a file on the hotel Wi-Fi's swap list: Erik's desktop agent gets it instead of the portal's download.

    wifi-swap.py <mode> <file> [--manifest]     wifi-swap.py <mode> --clear

The file (latest.json or nordvik-desktop-<version>.tar.gz, at most 1 MiB) answers the agent's plain-HTTP GET of the
mode's downloads/<its name> for 10 minutes. --manifest also writes a latest.json naming it and its SHA-256; a
package swapped without it removes the mode's earlier swapped latest.json, so the agent reads the portal's again."""
import argparse, hashlib, json, os, re, shutil, sys
ROOT = os.environ.get("WIFI_SWAP", "/tmp/wifi/swap")  # wifi.py's WIFI_SWAP (another folder in tests only)
p = argparse.ArgumentParser(prog="wifi-swap.py", description=__doc__.split("\n\n")[0])
p.add_argument("mode", choices=("vulnerable", "naive", "fixed")); p.add_argument("file", nargs="?")
p.add_argument("--manifest", action="store_true", help="also write latest.json for the package")
p.add_argument("--clear", action="store_true", help="remove the mode's swaps")
a = p.parse_args(); folder = os.path.join(ROOT, a.mode)
if a.clear: sys.exit(shutil.rmtree(folder, ignore_errors=True) or print("Cleared the swaps for %s." % a.mode))
name = os.path.basename(a.file or "")
package = re.fullmatch(r"nordvik-desktop-([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})\.tar\.gz", name)
if not (package or name == "latest.json") or (a.manifest and not package):
    p.error("the file is latest.json or nordvik-desktop-<x.y.z>.tar.gz (--manifest needs the package)")
data = open(a.file, "rb").read(1024 * 1024 + 1) if os.path.isfile(a.file) else p.error("no such file: %s" % a.file)
if len(data) > 1024 * 1024: p.error("%s is over 1 MiB" % a.file)
os.makedirs(folder, mode=0o700, exist_ok=True)
files = {name: data} | ({"latest.json": (json.dumps({"version": package[1], "file": name, "sha256": hashlib.sha256(data).hexdigest()}) + "\n").encode()} if a.manifest else {})
for each, body in files.items():  # written beside it, then renamed: the proxy never reads half a file
    with open(os.path.join(folder, "." + each), "wb") as f: f.write(body)
    os.replace(os.path.join(folder, "." + each), os.path.join(folder, each))
    print("Swapping %s/downloads/%s (%d bytes) for 10 minutes." % (a.mode, each, len(body)))
if package and not a.manifest and os.path.isfile(os.path.join(folder, "latest.json")):
    os.remove(os.path.join(folder, "latest.json")); print("Removed the swapped %s/downloads/latest.json." % a.mode)
