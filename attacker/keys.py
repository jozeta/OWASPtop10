"""Send-to-terminal service: types text into the `attack` tmux session.

If the session is gone (the shell in it was ended), it is created again first, the same way the
terminal's `tmux new-session -A` does, so Send keeps working and the next reconnect shows the text.

POST /send, one JSON body, anything else -> 404. Listens on ATTACKER_BIND:7001 only.
  {"text": "..."}                            types the text, no Enter (Send)                -> 204
  {"text": "...", "type": true,
   "instant"?: bool, "run"?: id}             types it key by key, waits, presses Enter,    -> 204
                                             then waits until the shell is back in front
                                             (200 {"running": true} when it is not within WAIT_S)
  {"stop": true, "run"?: id}                 stops a type run before its Enter             -> 204
                                             (200 {"entered": true} when Enter was already pressed;
                                             a stop naming a run that hasn't begun keeps it from starting)
  {"screen": true}                           reads the pane's text, colours kept           -> 200 {"text"}
                                             (a read-only `tmux capture-pane -p -e`, its last 64 KiB:
                                             the guided stage's still of a terminal step)
  {"clear": true}                            empties the prompt line, the screen and the     -> 204
                                             history (a fresh guided presentation); only while
                                             the login shell is in front, else 409 "still running"
                                             (502 when tmux can't say what is in front)
While any send, type run or clear is in progress (a plain Send takes a moment too, so overlapping Sends can
get this as well) every send or type is refused with 409 {"error": "busy"}; a type run that was
stopped, or that ran past its wall-clock deadline, answers 409 {"error": "stopped"} and never presses
Enter. A stop that arrives after the run began but before its first key is kept.
The text rules are the same as presenter/src/terminal.ts (validateTerminalText). The presenter lets
only a lesson's own command through in type mode; this service still bounds the run on its own
(one line, 4096 characters, the whole run within about 10.4 s) and never logs the text.
The schedule is presenter/client/guide-pace.ts's long-text rule (test/unit/keys-type.test.ts).
A type run first clears the prompt line (C-e, C-u), so leftover text never becomes part of the line that
runs, and clears it again when it ends "stopped". A type run that finds another program in front of the pane's login shell (the name of its first process)
types nothing and answers 409 {"error": "still running"}, so a retry never types into a running program.
After Enter a type run waits until the pane's foreground command (tmux's #{pane_current_command}) is that
login shell again, for QUIET_POLLS samples in a row, at most WAIT_S: so a guided step ends
when its command has ended (its still holds the output) and a replay never types into a program that
still reads keys (test/unit/keys-wait.test.ts). A stop during that wait ends it.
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
WAIT_S = 90  # after Enter: how long a run waits for its command to end
SETTLE_S = 0.3  # after Enter, before the first look: the shell forks the command
POLL_S = 0.2
QUIET_POLLS = 3  # the shell in front this many samples in a row (a loop is briefly the shell between commands)
RUN_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
STOPPED_RUNS = 32  # how many early stops (for runs not begun yet) are kept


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
    """-> (kind, text, instant) for kind "send", "type", "stop", "screen" or "clear", or None for a body that isn't one."""
    if not isinstance(body, dict):
        return None
    if "run" in body and run_of(body) is None:
        return None
    if "stop" in body:
        return ("stop", None, False) if set(body) <= {"stop", "run"} and body["stop"] is True else None
    if "screen" in body:
        # `is True`: in Python 1 == True, and only the JSON literal true is a screen read.
        return ("screen", None, False) if len(body) == 1 and body["screen"] is True else None
    if "clear" in body:
        return ("clear", None, False) if len(body) == 1 and body["clear"] is True else None
    text = validate(body.get("text"))
    if text is None:
        return None
    flags = {}
    for key in ("type", "instant"):
        value = body.get(key, False)
        if not isinstance(value, bool):
            return None
        flags[key] = value
    if "run" in body and not flags["type"]:
        return None  # a run id belongs to a type run (or its stop) only
    return ("type" if flags["type"] else "send", text, flags["instant"])


def run_of(body):
    """The body's run id (a type run, or the stop that names it), or None when it has none or a bad one."""
    run = body.get("run") if isinstance(body, dict) else None
    return run if isinstance(run, str) and RUN_ID.match(run) else None


class Typist:
    """Types a line key by key, then presses Enter; stop() ends the run before its Enter.

    begin() marks a run started (the handler calls it right after taking RUN_LOCK), so a stop that
    arrives before the first key is kept; finish() ends it. run() begins by itself when nobody did.
    stop() answers "stopped" (a run was stopped), "idle" (nothing runs) or "late" (Enter was already
    pressed): the Enter and the final stop check happen under one lock, so exactly one of them wins.
    A run that outlives its wall-clock deadline never presses Enter.
    """

    def __init__(self, send_keys, press_enter, sleep, rand=random.random, clock=time.monotonic, deadline_s=DEADLINE_S, foreground=None, wait_s=WAIT_S, shell=None, clear_line=None):
        self._send_keys = send_keys
        self._press_enter = press_enter
        self._sleep = sleep
        self._rand = rand
        self._clock = clock
        self._deadline_s = deadline_s
        self._foreground = foreground
        self._shell = shell  # the pane's login shell (login_shell); else what is in front at the start
        self._wait_s = wait_s
        self._clear_line = clear_line  # empties the prompt line (keys, not text): leftovers never run
        self._guard = threading.Lock()
        self._running = False
        self._stopped = False
        self._entered = False
        self._left = False  # a stop after Enter: stop waiting for the command
        self._run_id = None
        self._early = []  # runs a stop named before they began

    def begin(self, run=None):
        with self._guard:
            self._running, self._entered, self._left = True, False, False
            self._run_id = run
            self._stopped = run is not None and run in self._early
            if self._stopped:
                self._early.remove(run)

    def finish(self):
        with self._guard:
            self._running = self._stopped = self._entered = self._left = False
            self._run_id = None

    def stop(self, run=None):
        with self._guard:
            if not self._running or (run is not None and run != self._run_id):
                # Not this run (yet): a named stop is kept, so the run it names never starts. That includes a
                # holder without a run id (a clear or a plain Send): the stop is never used up on it.
                if run is not None:
                    self._early = (self._early + [run])[-STOPPED_RUNS:]
                return "idle"
            if self._entered:
                self._left = True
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
        result = self._type(text, instant, deadline)
        if result == "stopped" and self._clear_line is not None:
            self._clear_line()  # the keys typed so far never wait for a later Enter
        return result

    def _type(self, text, instant, deadline):
        # The pane's login shell: the command has ended when it is in front again. A run that finds
        # another program in front (a retry after "running") types nothing, or its keys would go to it.
        shell = None
        if self._foreground is not None:
            in_front = self._foreground()
            shell = self._shell() if self._shell is not None else in_front
            if shell is not None and in_front is not None and in_front != shell:
                return "still-running"
        if self._clear_line is not None:
            self._clear_line()  # leftover prompt text would be the start of the line that runs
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
        return self._wait_for_shell(shell)

    def _wait_for_shell(self, shell):
        """After Enter: "done" once `shell` is in front again (QUIET_POLLS in a row), "running" past wait_s or on a stop."""
        if self._foreground is None or shell is None:
            return "done"
        end = self._clock() + self._wait_s
        self._sleep(SETTLE_S)
        quiet = 0
        while True:
            with self._guard:
                if self._left:
                    return "running"
            now = self._foreground()
            quiet = quiet + 1 if now is None or now == shell else 0
            if quiet >= QUIET_POLLS:
                return "done"
            if self._clock() >= end:
                return "running"
            self._sleep(POLL_S)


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
    # tmux's parser ends a command at an argument that ends in ";" (even after -l --), so a trailing ";" would never
    # be typed; "\;" types as ";". Key-by-key typing sends many such pieces (a lone ";" among them).
    if text.endswith(";"):
        text = text[:-1] + "\\;"
    tmux("send-keys", "-t", TARGET, "-l", "--", text)


def clear_line():
    """End of line, then kill to its start: the prompt is empty whatever was left on it (keys, no -l)."""
    tmux("send-keys", "-t", TARGET, "C-e", "C-u")


def press_enter():
    tmux("send-keys", "-t", TARGET, "Enter")


PROC = "/proc"


def login_shell():
    """The pane's login shell: the name of its first process (#{pane_pid}), or None when it can't be read."""
    try:
        r = subprocess.run(["tmux", "display-message", "-p", "-t", TARGET, "#{pane_pid}"], capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return None
    pid = r.stdout.decode("ascii", errors="replace").strip()
    if r.returncode != 0 or not pid.isdigit():
        return None
    try:
        with open(os.path.join(PROC, pid, "comm"), encoding="utf-8", errors="replace") as f:
            return f.read().strip() or None
    except OSError:
        return None


def foreground():
    """The pane's foreground command (tmux's #{pane_current_command}), or None when tmux can't say."""
    try:
        r = subprocess.run(["tmux", "display-message", "-p", "-t", TARGET, "#{pane_current_command}"], capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if r.returncode != 0:
        return None
    return r.stdout.decode("utf-8", errors="replace").strip() or None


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


HISTORY_POLL_S = 0.1  # a clear's look at the history size while the shell redraws
HISTORY_MIN_POLLS = 2  # stable only after this many looks: before the shell has drawn, the size is stable too
HISTORY_MAX_POLLS = 10  # about 1 s at most


def history_size():
    """The pane's history size (tmux's #{history_size}), or None when tmux can't say."""
    try:
        r = subprocess.run(["tmux", "display-message", "-p", "-t", TARGET, "#{history_size}"], capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return None
    value = r.stdout.decode("ascii", errors="replace").strip()
    return int(value) if r.returncode == 0 and value.isdigit() else None


def clear_pane(foreground, shell, tmux_call, sleep, size=history_size):
    """A fresh presentation's clean terminal: "cleared", "still-running" (nothing done) when another
    program than the login shell is in front, so a running command is never interrupted, or "tmux-failed"
    (nothing done) when tmux can't name either.

    The prompt line is emptied (C-e C-u), the shell redraws its prompt on a clean screen (C-l), and the
    history goes twice: at once, and again once its size has stopped changing (tmux scrolls the cleared
    screen into it when the shell redraws), after HISTORY_MIN_POLLS and at most HISTORY_MAX_POLLS looks.
    """
    in_front, login = foreground(), shell()
    if in_front is None or login is None:
        return "tmux-failed"
    if in_front != login:
        return "still-running"
    tmux_call("send-keys", "-t", TARGET, "C-e", "C-u")
    tmux_call("send-keys", "-t", TARGET, "C-l")
    tmux_call("clear-history", "-t", TARGET)
    last = None
    for polls in range(1, HISTORY_MAX_POLLS + 1):
        sleep(HISTORY_POLL_S)
        now = size()
        if now is not None and now == last and polls >= HISTORY_MIN_POLLS:
            break
        last = now
    tmux_call("clear-history", "-t", TARGET)
    return "cleared"


TYPIST = Typist(send_keys, press_enter, time.sleep, foreground=foreground, shell=login_shell, clear_line=clear_line)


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
        run = run_of(body)
        if kind == "screen":
            # Not under RUN_LOCK: reading the pane never types, so it may run beside a Send.
            try:
                return self.reply(200, {"text": capture_screen()})
            except (OSError, subprocess.TimeoutExpired):
                return self.reply(502, {"error": "tmux failed"})
        if kind == "stop":
            if TYPIST.stop(run) == "late":
                return self.reply(200, {"entered": True})
            return self.reply(204)
        if not RUN_LOCK.acquire(blocking=False):
            return self.reply(409, {"error": "busy"})
        TYPIST.begin(run)  # from here a stop is kept, even before the first key
        try:
            ensure_session()
            result = None
            if kind == "clear":
                result = clear_pane(foreground, login_shell, tmux, time.sleep)
            elif kind == "send":
                send_keys(text)
            else:
                result = TYPIST.run(text, instant)
            if result == "stopped":
                return self.reply(409, {"error": "stopped"})
            if result == "still-running":
                return self.reply(409, {"error": "still running"})
            if result == "running":
                return self.reply(200, {"running": True})
            if result == "tmux-failed":
                return self.reply(502, {"error": "tmux failed"})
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
