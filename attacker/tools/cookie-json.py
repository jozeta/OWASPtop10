#!/usr/bin/python3 -I
"""Read and write the shop's nordvik_profile cookie: base64 of a JSON object, then any parts after a dot.

    cookie-json.py decode <value>              the JSON, then what each part after it is
    cookie-json.py encode '<json>' [--sha256]  base64 of the JSON; --sha256 adds .<SHA-256 of that base64>"""
import base64, binascii, hashlib, json, sys, urllib.parse
args = sys.argv[1:]
if args[:1] not in (["decode"], ["encode"]) or len(args) not in (2, 3) or args[2:] not in ([], ["--sha256"]) or (args[0] == "decode" and len(args) != 2):
    sys.stderr.write(__doc__.split("\n\n")[1] + "\n"); sys.exit(2)
try:
    if args[0] == "encode":
        b64 = base64.b64encode(json.dumps(json.loads(args[1]), separators=(",", ":"), ensure_ascii=False).encode()).decode()
        print(b64 + ("." + hashlib.sha256(b64.encode()).hexdigest() if args[2:] else ""))
    else:  # a bare value, or the whole Set-Cookie line: the name, Express's percent-encoding and the attributes go
        parts = urllib.parse.unquote(args[1].split(";")[0].strip().removeprefix("nordvik_profile=")).split(".")
        if len(parts) > 3:
            sys.exit("cookie-json.py: not a profile cookie (more than three parts)")
        raw = parts[0].replace("-", "+").replace("_", "/")
        text = base64.b64decode(raw + "=" * (-len(raw) % 4), validate=True).decode()
        json.loads(text)  # JSON, or the one-line refusal below
        print(text)
        if len(parts) == 2: print("hash: %s (SHA-256 of the base64 part, no key)" % parts[1])
        if len(parts) == 3: print("key id: %s\nmac: %s (HMAC-SHA-256: only the server's key makes it)" % (parts[1], parts[2]))
except (ValueError, binascii.Error) as e:
    sys.exit("cookie-json.py: not base64 of JSON (%s)" % e)
