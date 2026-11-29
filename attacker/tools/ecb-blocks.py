#!/usr/bin/env python3
"""Cut, paste and bit-flip the 16-byte blocks of a base64url cookie value (the attacker's helper for
ecb-prefs-cookie). It has no AES in it: the attacker never has the key, and none of this needs it.

    ecb-blocks.py split <base64url>
        prints the 16-byte blocks in hex, numbered from 0
    ecb-blocks.py join <base64url>:<from>-<to> [<base64url>:<from>-<to> ...]
        takes the blocks <from> to <to> (both included; a single "<base64url>:<n>" is one block) of
        each value, in the order given, and prints them as one new base64url value
    ecb-blocks.py flip <base64url> <block> <known-16-bytes> <wanted-16-bytes>
        CBC bit flipping: XORs known^wanted into the block before <block>, so that the plaintext of
        <block> changes from <known> to <wanted> (the block before it turns to noise). <block> counts
        from 0 and must be 1 or more; the 16 bytes accept \\xNN escapes (and \\\\ for a backslash)

Values are base64url, with or without "=" padding; the output has none.
"""

import base64
import re
import sys

BLOCK = 16


def fail(message):
    sys.exit("ecb-blocks.py: %s" % message)


def decode(value):
    if not re.fullmatch(r"[A-Za-z0-9_-]*={0,2}", value):
        fail("not base64url: %r" % value[:40])
    try:
        data = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except ValueError:
        fail("not base64url: %r" % value[:40])
    if not data or len(data) % BLOCK:
        fail("%d bytes is not a whole number of %d-byte blocks" % (len(data), BLOCK))
    return data


def encode(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def blocks(data):
    return [data[i:i + BLOCK] for i in range(0, len(data), BLOCK)]


def unescape(text):
    """Exactly 16 bytes from `text`: \\xNN and \\\\ are escapes, everything else is its UTF-8 bytes."""
    out = bytearray()
    i = 0
    while i < len(text):
        if text.startswith("\\x", i) and re.fullmatch(r"[0-9a-fA-F]{2}", text[i + 2:i + 4]):
            out.append(int(text[i + 2:i + 4], 16))
            i += 4
        elif text.startswith("\\\\", i):
            out.append(0x5C)
            i += 2
        else:
            out += text[i].encode("utf-8")
            i += 1
    if len(out) != BLOCK:
        fail("%r is %d bytes, a block is %d" % (text, len(out), BLOCK))
    return bytes(out)


def split(value):
    for number, block in enumerate(blocks(decode(value))):
        print("%d %s" % (number, block.hex()))


def join(specs):
    out = b""
    for spec in specs:
        m = re.fullmatch(r"([A-Za-z0-9_=-]+):(\d+)(?:-(\d+))?", spec)
        if not m:
            fail("expected <base64url>:<from>-<to>, got %r" % spec[:60])
        first = int(m.group(2))
        last = int(m.group(3) if m.group(3) is not None else m.group(2))
        parts = blocks(decode(m.group(1)))
        if first > last or last >= len(parts):
            fail("blocks %d-%d are not in a value with %d blocks (0 to %d)" % (first, last, len(parts), len(parts) - 1))
        out += b"".join(parts[first:last + 1])
    print(encode(out))


def flip(value, number, known, wanted):
    parts = blocks(decode(value))
    if not re.fullmatch(r"\d+", number) or not 1 <= int(number) < len(parts):
        fail("block must be a number from 1 to %d (block 0 has no block before it)" % (len(parts) - 1))
    at = int(number) - 1
    delta = bytes(a ^ b for a, b in zip(unescape(known), unescape(wanted)))
    parts[at] = bytes(a ^ b for a, b in zip(parts[at], delta))
    print(encode(b"".join(parts)))


def main(argv):
    if len(argv) == 2 and argv[0] == "split":
        return split(argv[1])
    if len(argv) >= 2 and argv[0] == "join":
        return join(argv[1:])
    if len(argv) == 5 and argv[0] == "flip":
        return flip(*argv[1:])
    sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
