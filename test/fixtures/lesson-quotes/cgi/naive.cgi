#!/opt/bash-patched/bin/bash
# VULNERABLE ON PURPOSE: A06 fixture (naive)
printf 'Content-Type: text/plain\r\n\r\n'
printf 'Shell: GNU bash %s\n' "$BASH_VERSION"
