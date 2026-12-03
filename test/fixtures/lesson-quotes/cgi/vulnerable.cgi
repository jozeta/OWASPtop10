#!/opt/bash-old/bin/bash
# VULNERABLE ON PURPOSE: A06 fixture
printf 'Content-Type: text/plain\r\n\r\n'
printf 'Shell: GNU bash %s\n' "$BASH_VERSION"
