"""Send-to-terminal service: types text into the `attack` tmux session.

If the session is gone (the shell in it was ended), it is created again first, the same way the
terminal's `tmux new-session -A` does, so Send keeps working and the next reconnect shows the text.

POST /send, one JSON body, anything else -> 404. Listens on ATTACKER_BIND:7001 only.
  {"text": "..."}                            types the text, no Enter (Send)                -> 204
  {"text": "...", "type": true,
   "instant"?: bool}                         types it key by key, waits, presses Enter     -> 204
  {"stop": true}                             stops a type run before its Enter             -> 204
                                             (200 {"entered": true} when Enter was already pressed)
  {"screen": true}                           reads the pane's text, colours kept           -> 200 {"text"}
                                             (a read-only `tmux capture-pane -p -e`, its last 64 KiB:
                                             the guided stage's still of a terminal step)
While any send or type run is in progress (a plain Send takes a moment too, so overlapping Sends can
get this as well) every send or type is refused with 409 {"error": "busy"}; a type run that was
stopped, or that ran past its wall-clock deadline, answers 409 {"error": "stopped"} and never presses
Enter. A stop that arrives after the run began but before its first key is kept.
The text rules are the same as presenter/src/terminal.ts (validateTerminalText). The presenter lets
only a lesson's own command through in type mode; this service still bounds the run on its own
(one line, 4096 characters, the whole run within about 10.4 s) and never logs the text.
The schedule is presenter/client/guide-pace.ts's long-text rule (test/unit/keys-type.test.ts).
"""

import json
import math
import os
import random
import re
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 7001
MAX_TEXT = 4096
MAX_BODY = 32 * 1024  # 4096 characters of JSON-escaped, 4-byte text still fits
SESSION = "attack"
# "=" makes tmux match the session name exactly, never as a prefix; ":" is its active pane.
TARGET = "=" + SESSION + ":"
# C0 controls except tab, DEL, C1 controls, and lone surrogates (JSON "\ud800" escapes decode to them).
CONTROL = re.compile(r"[\x00-\x08\x0a-\x1f\x7f-\x9f\ud800-\udfff]")

# The pace (the same numbers as PACE in presenter/client/guide-pace.ts).
HUMAN_MS_NUM = 1000
HUMAN_CPS = 9
JITTER = 0.3
PUNCT_PAUSE_MS = 120
HUMAN_CHARS = 40
FAST_CPS = 25
BUDGET_MS = 10000
BEFORE_ENTER_MS = 400
BEFORE_ENTER_INSTANT_MS = 150
PUNCT = re.compile(r"[ \t.,;:!?]")
DEADLINE_S = 15  # wall clock for one run: the schedule is bounded by BUDGET_MS, the rest is slack for tmux
JOIN_UNDER_MS = 10  # a key due sooner than this joins the previous send-keys call


def validate(text):
    if not isinstance(text, str) or not 1 <= len(text) <= MAX_TEXT or CONTROL.search(text):
        return None
    return text


def _round(x):
    return math.floor(x + 0.5)


def _human_delays(chars, rand):
    base = HUMAN_MS_NUM / HUMAN_CPS
    out = []
    for i, _ in enumerate(chars):
        jitter = 1 + JITTER * (2 * rand() - 1)
        pause = PUNCT_PAUSE_MS if i > 0 and PUNCT.match(chars[i - 1]) else 0
        out.append(_round(base * jitter) + pause)
    return out


def schedule(text, rand):
    """One delay in ms per character: the wait before that key (a long text types fast after its head)."""
    chars = list(text)
    head = _human_delays(chars[:HUMAN_CHARS], rand)
    tail_count = len(chars) - len(head)
    if tail_count <= 0:
        return head
    fast_ms = _round(HUMAN_MS_NUM / FAST_CPS)
    tail = max(0, min(fast_ms, (BUDGET_MS - sum(head)) // tail_count))
    return head + [tail] * tail_count


def parse_body(body):
    """-> (kind, text, instant) for kind "send", "type" or "stop", or None for a body that isn't one."""
    if not isinstance(body, dict):
        return None
    if "stop" in body:
        return ("stop", None, False) if body == {"stop": True} else None
    if "screen" in body:
        # `is True`: in Python 1 == True, and only the JSON literal true is a screen read.
        return ("screen", None, False) if len(body) == 1 and body["screen"] is True else None
    text = validate(body.get("text"))
    if text is None:
        return None
    flags = {}
    for key in ("type", "instant"):
        value = body.get(key, False)
        if not isinstance(value, bool):
            return None
        flags[key] = value
    return ("type" if flags["type"] else "send", text, flags["instant"])


class Typist:
    """Types a line key by key, then presses Enter; stop() ends the run before its Enter.

    begin() marks a run started (the handler calls it right after taking RUN_LOCK), so a stop that
    arrives before the first key is kept; finish() ends it. run() begins by itself when nobody did.
    stop() answers "stopped" (a run was stopped), "idle" (nothing runs) or "late" (Enter was already
    pressed): the Enter and the final stop check happen under one lock, so exactly one of them wins.
    A run that outlives its wall-clock deadline never presses Enter.
    """

    def __init__(self, send_keys, press_enter, sleep, rand=random.random, clock=time.monotonic, deadline_s=DEADLINE_S):
        self._send_keys = send_keys
        self._press_enter = press_enter
        self._sleep = sleep
        self._rand = rand
        self._clock = clock
        self._deadline_s = deadline_s
        self._guard = threading.Lock()
        self._running = False
        self._stopped = False
        self._entered = False

    def begin(self):
        with self._guard:
            self._running, self._stopped, self._entered = True, False, False

    def finish(self):
        with self._guard:
            self._running = self._stopped = self._entered = False

    def stop(self):
        with self._guard:
            if not self._running:
                return "idle"
            if self._entered:
                return "late"
            self._stopped = True
            return "stopped"

    def _is_stopped(self):
        with self._guard:
            return self._stopped

    def run(self, text, instant):
        with self._guard:
            started = self._running
        if not started:
            self.begin()
        try:
            return self._run(text, instant, self._clock() + self._deadline_s)
        finally:
            if not started:
                self.finish()

    def _run(self, text, instant, deadline):
        if self._is_stopped():
            return "stopped"
        if instant:
            self._send_keys(text)
            wait = BEFORE_ENTER_INSTANT_MS
        else:
            pending = ""  # keys already waited for, sent when the next key has its own wait
            for ch, delay in zip(text, schedule(text, self._rand)):
                if delay < JOIN_UNDER_MS and pending:
                    pending += ch
                    continue
                if pending:
                    self._send_keys(pending)
                    pending = ""
                self._sleep(delay / 1000)
                if self._is_stopped() or self._clock() > deadline:
                    return "stopped"
                pending = ch
            if pending:
                self._send_keys(pending)
            wait = BEFORE_ENTER_MS
        self._sleep(wait / 1000)
        with self._guard:
            if self._stopped or self._clock() > deadline:
                return "stopped"
            self._press_enter()
            self._entered = True
        return "done"


# At most one send or type run at a time; stop() does not take it, so it can arrive while typing.
RUN_LOCK = threading.Lock()


def tmux(*args):
    if subprocess.run(["tmux", *args], capture_output=True, timeout=5).returncode != 0:
        raise OSError("tmux failed")


def ensure_session():
    if subprocess.run(["tmux", "has-session", "-t", "=" + SESSION], capture_output=True, timeout=5).returncode != 0:
        subprocess.run(
            ["tmux", "-u", "new-session", "-d", "-s", SESSION, "-x", "120", "-y", "30"],
            capture_output=True,
            timeout=5,
        )


def send_keys(text):
    tmux("send-keys", "-t", TARGET, "-l", "--", text)


def press_enter():
    tmux("send-keys", "-t", TARGET, "Enter")


MAX_SCREEN = 64 * 1024  # bytes of the pane's text: a full pane with its colours is a few KiB


def bound_screen(data):
    """The last MAX_SCREEN bytes, from a line start (never inside an escape sequence), as text."""
    if len(data) > MAX_SCREEN:
        tail = data[-MAX_SCREEN:]
        cut = tail.find(b"\n")
        data = tail[cut + 1 :] if cut >= 0 else b""
    return data.decode("utf-8", errors="replace")


def capture_screen():
    """The pane's text with its SGR colours (-e). Read-only: capture-pane changes nothing in the session."""
    r = subprocess.run(["tmux", "capture-pane", "-p", "-e", "-t", TARGET], capture_output=True, timeout=5)
    if r.returncode != 0:
        raise OSError("tmux failed")
    return bound_screen(r.stdout)


TYPIST = Typist(send_keys, press_enter, time.sleep)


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
        parsed = parse_body(body)
        if parsed is None:
            return self.reply(400, {"error": "invalid text"})
        kind, text, instant = parsed
        if kind == "screen":
            # Not under RUN_LOCK: reading the pane never types, so it may run beside a Send.
            try:
                return self.reply(200, {"text": capture_screen()})
            except (OSError, subprocess.TimeoutExpired):
                return self.reply(502, {"error": "tmux failed"})
        if kind == "stop":
            if TYPIST.stop() == "late":
                return self.reply(200, {"entered": True})
            return self.reply(204)
        if not RUN_LOCK.acquire(blocking=False):
            return self.reply(409, {"error": "busy"})
        TYPIST.begin()  # from here a stop is kept, even before the first key
        try:
            ensure_session()
            if kind == "send":
                send_keys(text)
            elif TYPIST.run(text, instant) == "stopped":
                return self.reply(409, {"error": "stopped"})
        except (OSError, subprocess.TimeoutExpired):
            return self.reply(502, {"error": "tmux failed"})
        finally:
            TYPIST.finish()
            RUN_LOCK.release()
        self.reply(204)

    def log_message(self, fmt, *args):
        # Never log the typed text or the screen; the request line has only the path.
        sys.stderr.write("keys: %s\n" % (fmt % args))


def main():
    bind = os.environ.get("ATTACKER_BIND", "")
    if bind in ("", "0.0.0.0", "::", "*"):
        sys.exit("keys: ATTACKER_BIND must be a specific address")
    server = ThreadingHTTPServer((bind, PORT), Handler)
    server.daemon_threads = True
    server.serve_forever()


if __name__ == "__main__":
    main()
