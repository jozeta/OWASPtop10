#!/bin/bash
# Fixed: the system's current Bash.
printf 'Content-Type: text/plain\r\n\r\n'
printf 'Shell: GNU bash %s\n' "$BASH_VERSION"
