#!/opt/bash-4.3.26/bin/bash
# VULNERABLE ON PURPOSE: A06 shellshock-cgi
# CVE-2014-6278: the vendor's September 2014 hotfix, GNU Bash 4.3 with patches 001 to 026. The classic payload no
# longer runs, but the function parser still imports any variable and runs lcamtuf's form (fixed by patch 027).
# The status panel of the Fjordstore NAS-2400's console. It reads no request input.
echo "Content-Type: text/plain; charset=utf-8"; echo
echo "Fjordstore NAS-2400 · status"
echo "Shell: GNU bash ${BASH_VERSION%%(*}"
read -r up _ < /proc/uptime
up=${up%.*}
echo "Up $((up / 86400)) days, $((up % 86400 / 3600)) hours"
cat /var/www/data/fjordstore/volumes.txt
