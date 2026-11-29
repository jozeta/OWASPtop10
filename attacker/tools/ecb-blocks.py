#!/usr/bin/python3 -I
"""Look at, cut, paste and bit-flip the 16-byte blocks of a base64url cookie value (the attacker's helper
for the A02 encryption-mode lessons). It has no AES in it: the attacker never has the key, and none of
this needs it.

    ecb-blocks.py split <value | jar> [--full]
        one line per 16-byte block: its number, the first 8 hex digits (--full: all 32) and, when it
        repeats an earlier block, "= block <n>"; then says whether two blocks are the same
    ecb-blocks.py cookie <jar>
        prints the jar's nordvik_prefs value
    ecb-blocks.py join <value>:<from>-<to> | <value>:<n> ...
        takes the blocks <from> to <to> (both included; "<value>:<n>" is one block) of each value, in
        the order given, and prints them as one new value
    ecb-blocks.py flip <value | jar> --from <text> --to <text> [--block <n>]
        CBC bit flipping: <n> (default: the last block) is the block that holds <text> before
        padding; the tool XORs the difference of the two padded texts into block <n> - 1, so that block
        <n> reads <to> after the next decryption (block <n> - 1 turns to noise). Prints only the new
        value, so it pipes into use-cookie.py

A <jar> is a path to a Netscape cookie jar (curl -c, the #HttpOnly_ lines included). Values are
base64url, with or without "=" padding; the output has none. Block 0 of a CBC cookie is its IV.
"""

import argparse
import base64
import os
import re
import sys

BLOCK = 16
COOKIE = "nordvik_prefs"
MAX_TEXT = BLOCK - 1


def fail(message):
    sys.exit("ecb-blocks.py: %s" % message)


def jar_value(path):
    """The nordvik_prefs value in the Netscape cookie jar at `path`."""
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
        if len(fields) >= 7 and fields[5] == COOKIE:
            return fields[6].strip()
    fail("no %s cookie in %s" % (COOKIE, path))


def value_of(arg):
    """`arg` as a cookie value: the jar's nordvik_prefs when it is a path that exists."""
    return jar_value(arg) if os.path.isfile(arg) else arg


def decode(value, whole=True):
    if not re.fullmatch(r"[A-Za-z0-9_-]*={0,2}", value):
        fail("not base64url: %r" % value[:40])
    try:
        data = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except ValueError:
        fail("not base64url: %r" % value[:40])
    if not data or (whole and len(data) % BLOCK):
        fail("%d bytes is not a whole number of %d-byte blocks" % (len(data), BLOCK))
    return data


def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def blocks(data):
    return [data[i:i + BLOCK] for i in range(0, len(data), BLOCK)]


def split(value, full):
    seen = {}
    first_repeat = None
    for number, block in enumerate(blocks(decode(value_of(value)))):
        hexed = block.hex() if full else block.hex()[:8]
        if block in seen:
            print("%d %s = block %d" % (number, hexed, seen[block]))
            first_repeat = first_repeat or (seen[block], number)
        else:
            seen[block] = number
            print("%d %s" % (number, hexed))
    if first_repeat:
        print("Blocks %d and %d are identical: the same 16 bytes in give the same 16 bytes out." % first_repeat)
    else:
        print("No two blocks are the same.")


def join(specs):
    out = b""
    for spec in specs:
        m = re.fullmatch(r"([A-Za-z0-9_=-]+):(\d+)(?:-(\d+))?", spec)
        if not m:
            fail("expected <value>:<from>-<to> or <value>:<n>, got %r" % spec[:60])
        first = int(m.group(2))
        last = int(m.group(3) if m.group(3) is not None else m.group(2))
        parts = blocks(decode(m.group(1)))
        if first > last or last >= len(parts):
            fail("blocks %d-%d are not in a value with %d blocks (0 to %d)" % (first, last, len(parts), len(parts) - 1))
        out += b"".join(parts[first:last + 1])
    print(encode(out))


def padded(text):
    """`text` as one block with PKCS#7 padding (at most 15 bytes)."""
    raw = text.encode("utf-8")
    if not raw or len(raw) > MAX_TEXT:
        fail("%r is %d bytes: it must be 1 to %d bytes, the most a block holds with padding" % (text, len(raw), MAX_TEXT))
    return raw + bytes([BLOCK - len(raw)]) * (BLOCK - len(raw))


def flip(value, known, wanted, number):
    delta = bytes(a ^ b for a, b in zip(padded(known), padded(wanted)))
    data = bytearray(decode(value_of(value), whole=False))
    if len(data) % BLOCK:
        # A GCM cookie (nonce, ciphertext, tag) is not whole blocks: flip the 16 bytes before the tag.
        sys.stderr.write("ecb-blocks.py: warning: %d bytes is not a whole number of %d-byte blocks; flipping the %d bytes before the last %d\n" % (len(data), BLOCK, BLOCK, BLOCK))
        start = len(data) - 2 * BLOCK
        if start < 0:
            fail("%d bytes is too short to flip" % len(data))
    else:
        count = len(data) // BLOCK
        number = count - 1 if number is None else number
        if not 1 <= number < count:
            fail("block must be a number from 1 to %d (block 0 has no block before it)" % (count - 1))
        start = (number - 1) * BLOCK
    for i, d in enumerate(delta):
        data[start + i] ^= d
    print(encode(bytes(data)))


def parser():
    p = argparse.ArgumentParser(prog="ecb-blocks.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="command", required=True)
    s = sub.add_parser("split")
    s.add_argument("value")
    s.add_argument("--full", action="store_true")
    c = sub.add_parser("cookie")
    c.add_argument("jar")
    j = sub.add_parser("join")
    j.add_argument("specs", nargs="+")
    f = sub.add_parser("flip")
    f.add_argument("value")
    f.add_argument("--from", dest="known", required=True)
    f.add_argument("--to", dest="wanted", required=True)
    f.add_argument("--block", type=int)
    return p


def main(argv):
    args = parser().parse_args(argv)
    if args.command == "split":
        split(args.value, args.full)
    elif args.command == "cookie":
        print(jar_value(args.jar))
    elif args.command == "join":
        join(args.specs)
    else:
        flip(args.value, args.known, args.wanted, args.block)


if __name__ == "__main__":
    main(sys.argv[1:])
