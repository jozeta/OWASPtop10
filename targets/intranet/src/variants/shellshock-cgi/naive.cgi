#!/opt/bash-4.3.26/bin/bash
# VULNERABLE ON PURPOSE: A06 shellshock-cgi: the September 2014 hotfix, Bash 4.3 with patches 001 to 026, still parses any variable as a function (CVE-2014-6278, until patch 027)
# The status panel of the Fjordstore NAS-2400's console. mod_cgi runs it with the shell on line 1 and passes every
# request header to that shell in the environment; the script itself reads no request input.
echo "Content-Type: text/plain; charset=utf-8"; echo
echo "Fjordstore NAS-2400 · status"
echo "Shell: GNU bash ${BASH_VERSION%%(*}"
read -r up _ < /proc/uptime
up=${up%.*}
echo "Up $((up / 86400)) days, $((up % 86400 / 3600)) hours"
cat /var/www/data/fjordstore/volumes.txt
