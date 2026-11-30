#!/usr/bin/python3 -I
"""Print the gopher:// URL that sends Redis commands to Nordvik's cache, ending with QUIT.

    gopher-url.py '<redis command>' ['<command>' ...]

Each argument is one Redis command as you would type it in redis-cli. The URL's path after the gopher
item type `_` is sent as raw bytes, so each command is followed by CRLF (%0D%0A), everything is
percent-encoded, and a final QUIT makes Redis hang up at once. Prints one line; sends nothing.
"""

import re
import sys
from urllib.parse import quote

BASE = "gopher://cache.nordvik.internal:6379/_"
COMMAND = re.compile(r"[^\x00-\x1f\x7f]{1,512}")  # one line of text: CR and LF would start another command
MAX_URL = 2048  # the fetch worker refuses longer URLs


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        sys.exit("usage: gopher-url.py '<redis command>' ['<command>' ...]")
    for command in argv:
        if not COMMAND.fullmatch(command) or not command.strip():
            sys.exit("gopher-url.py: one command per argument, on one line, at most 512 characters")
    url = BASE + quote("".join(c + "\r\n" for c in [*argv, "QUIT"]), safe="")
    if len(url) > MAX_URL:
        sys.exit("gopher-url.py: the URL would be %d characters; the worker takes at most %d" % (len(url), MAX_URL))
    print(url)


if __name__ == "__main__":
    main(sys.argv[1:])
