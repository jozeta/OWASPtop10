"""Send-to-terminal service: types text into the `attack` tmux session without pressing Enter.

If the session is gone (the shell in it was ended), it is created again first, the same way the
terminal's `tmux new-session -A` does, so Send keeps working and the next reconnect shows the text.

POST /send {"text": "..."} -> 204. Anything else -> 404. Listens on ATTACKER_BIND:7001 only.
The text rules are the same as presenter/src/terminal.ts (validateTerminalText).
"""

import json
import os
import re
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = 7001
MAX_TEXT = 4096
MAX_BODY = 32 * 1024  # 4096 characters of JSON-escaped, 4-byte text still fits
SESSION = "attack"
# "=" makes tmux match the session name exactly, never as a prefix; ":" is its active pane.
TARGET = "=" + SESSION + ":"
# C0 controls except tab, DEL, C1 controls, and lone surrogates (JSON "\ud800" escapes decode to them).
CONTROL = re.compile(r"[\x00-\x08\x0a-\x1f\x7f-\x9f\ud800-\udfff]")


def validate(text):
    if not isinstance(text, str) or not 1 <= len(text) <= MAX_TEXT or CONTROL.search(text):
        return None
    return text


class Handler(BaseHTTPRequestHandler):
    server_version = "keys"
    sys_version = ""

    def reply(self, status, body=None):
        data = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        if data:
            self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(404, {"error": "not found"})

    do_PUT = do_DELETE = do_PATCH = do_HEAD = do_GET

    def do_POST(self):
        if self.path != "/send":
            return self.reply(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self.reply(400, {"error": "Content-Length required"})
        if not 0 < length <= MAX_BODY:
            return self.reply(400, {"error": "invalid body size"})
        try:
            body = json.loads(self.rfile.read(length))
        except ValueError:
            return self.reply(400, {"error": "invalid JSON"})
        text = validate(body.get("text") if isinstance(body, dict) else None)
        if text is None:
            return self.reply(400, {"error": "invalid text"})
        try:
            if subprocess.run(["tmux", "has-session", "-t", "=" + SESSION], capture_output=True, timeout=5).returncode != 0:
                subprocess.run(
                    ["tmux", "-u", "new-session", "-d", "-s", SESSION, "-x", "120", "-y", "30"],
                    capture_output=True,
                    timeout=5,
                )
            result = subprocess.run(
                ["tmux", "send-keys", "-t", TARGET, "-l", "--", text],
                capture_output=True,
                timeout=5,
            )
        except (OSError, subprocess.TimeoutExpired):
            return self.reply(502, {"error": "tmux failed"})
        if result.returncode != 0:
            return self.reply(502, {"error": "tmux failed"})
        self.reply(204)

    def log_message(self, fmt, *args):
        # Never log the typed text; the request line has only the path.
        sys.stderr.write("keys: %s\n" % (fmt % args))


def main():
    bind = os.environ.get("ATTACKER_BIND", "")
    if bind in ("", "0.0.0.0", "::", "*"):
        sys.exit("keys: ATTACKER_BIND must be a specific address")
    HTTPServer((bind, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
