#!/usr/bin/python3 -I
"""Measure how many guesses per second John makes against each kind of password hash the lessons use.

    hash-speed.py [--threads <n>]

Makes one hash of each kind with the lab's own parameters (MD5, SHA-1, PBKDF2-HMAC-SHA1 with 1000 rounds,
argon2id with m=19456,t=2,p=1) from a password that no wordlist holds, lets John try the digits for two
seconds on each (OMP_NUM_THREADS=<n>, default 1: one core, one guess at a time) and prints the c/s of John's
last status line, rounded to two significant figures. It takes about 10 seconds and gives up after 14.
"""

import argparse
import hashlib
import os
import re
import subprocess
import sys
import tempfile
import time

PASSWORD = "speed-test-guess-me-not-x9"  # in no wordlist, and not all digits: John never finds it
SALT = b"nordvik-speed-s1"
# argon2id, m=19456 (19 MiB), t=2, p=1, of PASSWORD with SALT, made with Node's crypto.argon2Sync.
ARGON2 = "$argon2id$v=19$m=19456,t=2,p=1$bm9yZHZpay1zcGVlZC1zMQ$yySXHGk6rtFsJ/0VF/0Oz2/hAOgOqhA74CPVgLRyVU4"  # secret-scan:allow
RUN_SECONDS = 2
DEADLINE = 14  # seconds for the whole run
RATE = re.compile(r"(\d+(?:\.\d+)?)([KMG]?)c/s")
UNITS = {"": 1, "K": 1_000, "M": 1_000_000, "G": 1_000_000_000}


def fail(message):
    sys.exit("hash-speed.py: %s" % message)


def hashes():
    """(label, john --format, hash) for each kind."""
    pw = PASSWORD.encode()
    pbkdf2 = hashlib.pbkdf2_hmac("sha1", pw, SALT, 1000, 20).hex()
    return [
        ("MD5", "raw-md5", hashlib.md5(pw).hexdigest()),
        ("SHA-1", "raw-sha1", hashlib.sha1(pw).hexdigest()),
        ("PBKDF2-SHA1, 1000 rounds", "pbkdf2-hmac-sha1", "$pbkdf2-hmac-sha1$1000.%s.%s" % (SALT.hex(), pbkdf2)),
        ("argon2id, 19 MiB, 2 passes", "argon2", ARGON2),
    ]


def rate_of(output):
    """The guesses per second of the last status line that has a c/s, or None."""
    found = RATE.findall(output)
    return float(found[-1][0]) * UNITS[found[-1][1]] if found else None


def two_figures(value):
    if value < 100:
        return int(float("%.2g" % value))
    magnitude = 10 ** (len(str(int(value))) - 2)
    return int(round(value / magnitude)) * magnitude


def grouped(number):
    return "{:,}".format(number).replace(",", " ")


def measure(fmt, text, threads, work, deadline):
    path = os.path.join(work, "hash.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write("speed:%s\n" % text)
    if time.monotonic() > deadline:
        fail("this machine is too slow: John did not finish within %d seconds" % DEADLINE)
    env = dict(os.environ, OMP_NUM_THREADS=str(threads))
    cmd = ["john", "--format=" + fmt, "--incremental=digits", "--max-run-time=%d" % RUN_SECONDS,
           "--pot=" + os.path.join(work, "pot"), "--session=" + os.path.join(work, "session"), path]
    try:
        run = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=RUN_SECONDS + 1, stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        fail("john is not installed here")
    except subprocess.TimeoutExpired as e:
        return rate_of((e.stderr or b"").decode(errors="replace") if isinstance(e.stderr, bytes) else (e.stderr or ""))
    return rate_of(run.stdout + run.stderr)


def main(argv):
    p = argparse.ArgumentParser(prog="hash-speed.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--threads", type=int, default=1)
    args = p.parse_args(argv)
    if not 1 <= args.threads <= 256:
        fail("--threads is a number from 1 to 256")
    head = "one core, one guess at a time" if args.threads == 1 else "%d cores, one guess at a time" % args.threads
    rows = []
    deadline = time.monotonic() + DEADLINE
    with tempfile.TemporaryDirectory(prefix="hash-speed-") as work:
        for label, fmt, text in hashes():
            rate = measure(fmt, text, args.threads, work, deadline)
            if rate is None:
                fail("John printed no speed for %s" % label)
            rows.append((label, two_figures(rate)))
    print("%-32s%s" % (head, "guesses per second"))
    for label, rate in rows:
        print("%-32s%s" % (label, grouped(rate)))


if __name__ == "__main__":
    main(sys.argv[1:])
