#!/usr/bin/python3 -I
"""Make and read the PNGs of the ImageMagick lesson (standard library only).

    png-profile.py make <out.png> <file to read> [--chunk tEXt|zTXt|iTXt]
    png-profile.py read <in.png>

make: an 8x8 grey PNG with a text chunk "profile" = the path. read: the file inside the "Raw profile type ..." text
chunk ImageMagick wrote (decoded from hex), or "no profile in this image". ImageMagick 7.1.0-49 fails the whole
conversion when the path in the profile does not exist."""
import re, struct, sys, zlib

def chunk(kind, data): return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

def make(out, path, kind):
    key, text = b"profile\0", path.encode()
    body = {"tEXt": key + text, "zTXt": key + b"\0" + zlib.compress(text), "iTXt": key + b"\0\0\0\0" + text}[kind]
    head = struct.pack(">IIBBBBB", 8, 8, 8, 0, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(kind.encode(), body) + chunk(b"IDAT", zlib.compress(bytes(72))) + chunk(b"IEND", b"")
    open(out, "wb").write(png)
    print("wrote %s (%s profile = %s)" % (out, kind, path))

def read(path):
    png, i = open(path, "rb").read(), 8
    if png[:8] != b"\x89PNG\r\n\x1a\n": sys.exit("png-profile.py: %s is not a PNG" % path)
    while i + 12 <= len(png):
        size, kind = struct.unpack(">I4s", png[i:i + 8])
        key, _, data = png[i + 8:i + 8 + size].partition(b"\0")
        if kind == b"zTXt": data = zlib.decompress(data[1:])
        if kind in (b"tEXt", b"zTXt") and key.startswith(b"Raw profile type"):
            _, _, length, hexed = data.decode("latin1").split("\n", 3)
            sys.stdout.buffer.write(bytes.fromhex(re.sub(r"\s", "", hexed))[:int(length)]); return
        i += 12 + size
    print("no profile in this image")

a = sys.argv[1:]
if len(a) in (3, 5) and a[0] == "make" and a[3:4] in ([], ["--chunk"]) and (a[4:] or ["tEXt"])[0] in ("tEXt", "zTXt", "iTXt"): make(a[1], a[2], (a[4:] or ["tEXt"])[0])
elif len(a) == 2 and a[0] == "read": read(a[1])
else: sys.exit("usage: png-profile.py make <out.png> <file> [--chunk tEXt|zTXt|iTXt] | read <in.png>")
