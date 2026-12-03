#!/bin/bash
# Fixed: the current firmware's CGIs run the operating system's maintained Bash, which imports functions only from
# BASH_FUNC_ variables and never runs what follows a definition.
#
# The status panel of the Fjordstore NAS-2400's console. It reads no request input.
echo "Content-Type: text/plain; charset=utf-8"; echo
echo "Fjordstore NAS-2400 · status"
echo "Shell: GNU bash ${BASH_VERSION%%(*}"
read -r up _ < /proc/uptime
up=${up%.*}
echo "Up $((up / 86400)) days, $((up % 86400 / 3600)) hours"
cat /var/www/data/fjordstore/volumes.txt
