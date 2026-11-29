#!/usr/bin/env python3
"""Clone a Mersenne Twister (MT19937) from its outputs and predict the next ones (the attacker's
helper for random-share-link's naive mode).

    mt-clone.py < tokens.txt

tokens.txt holds one token per line, 156 of them in the order the server issued them: a token is four
32-bit MT19937 outputs, 8 hex digits each, written one after the other (32 hex digits). That is 624
outputs, the whole state: each output is invertible (untempering), so the 624 untempered words ARE
the generator's state, and its next outputs follow. With more than 156 lines the last 156 are used
(the ones just before the token to predict). Prints the next 5 tokens in the same format.
"""

import re
import sys

N = 624
WORDS_PER_TOKEN = 4
TOKENS = N // WORDS_PER_TOKEN
PREDICT = 5
M = 397
UPPER, LOWER = 0x80000000, 0x7FFFFFFF
MATRIX_A = 0x9908B0DF


def untemper(y):
    """Invert MT19937's tempering (y ^= y>>11; y ^= y<<7 & 0x9d2c5680; y ^= y<<15 & 0xefc60000; y ^= y>>18)."""
    y ^= y >> 18
    y ^= (y << 15) & 0xEFC60000
    # y ^= (y << 7) & 0x9D2C5680 reverses in steps of 7 bits.
    t = y
    for _ in range(5):
        t = y ^ ((t << 7) & 0x9D2C5680)
    y = t & 0xFFFFFFFF
    # y ^= y >> 11 reverses in steps of 11 bits.
    t = y
    for _ in range(3):
        t = y ^ (t >> 11)
    return t & 0xFFFFFFFF


def temper(y):
    y ^= y >> 11
    y ^= (y << 7) & 0x9D2C5680
    y ^= (y << 15) & 0xEFC60000
    y ^= y >> 18
    return y & 0xFFFFFFFF


def twist(state):
    """The next 624 untempered words after `state` (the standard MT19937 generation step)."""
    mt = list(state)
    for k in range(N):
        y = (mt[k] & UPPER) | (mt[(k + 1) % N] & LOWER)
        mt[k] = mt[(k + M) % N] ^ (y >> 1) ^ (MATRIX_A if y & 1 else 0)
    return mt


def main():
    tokens = [line.strip() for line in sys.stdin if line.strip()]
    for t in tokens:
        if not re.fullmatch(r"[0-9a-f]{32}", t):
            sys.exit("mt-clone.py: not 32 lowercase hex digits: %r" % t[:40])
    if len(tokens) < TOKENS:
        sys.exit("mt-clone.py: needs %d tokens, got %d" % (TOKENS, len(tokens)))
    outputs = [int(t[i:i + 8], 16) for t in tokens[-TOKENS:] for i in range(0, 32, 8)]
    state = [untemper(o) for o in outputs]
    # `state` is the generator right after producing these 624 outputs; the next 624 come from twisting it.
    following = [temper(w) for w in twist(state)]
    for k in range(PREDICT):
        print("".join("%08x" % w for w in following[k * WORDS_PER_TOKEN:(k + 1) * WORDS_PER_TOKEN]))


if __name__ == "__main__":
    main()
