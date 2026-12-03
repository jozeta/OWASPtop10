#!/opt/bash-4.3.0/bin/bash
# VULNERABLE ON PURPOSE: A06 shellshock-cgi: the firmware's GNU Bash 4.3, never patched, runs the commands after a function definition in any variable (CVE-2014-6271)
# The status panel of the Fjordstore NAS-2400's console. mod_cgi runs it with the shell on line 1 and passes every
# request header to that shell in the environment; the script itself reads no request input.
echo "Content-Type: text/plain; charset=utf-8"; echo
echo "Fjordstore NAS-2400 · status"
echo "Shell: GNU bash ${BASH_VERSION%%(*}"
read -r up _ < /proc/uptime
up=${up%.*}
echo "Up $((up / 86400)) days, $((up % 86400 / 3600)) hours"
cat /var/www/data/fjordstore/volumes.txt
