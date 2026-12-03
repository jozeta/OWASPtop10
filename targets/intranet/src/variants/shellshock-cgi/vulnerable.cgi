#!/opt/bash-4.3.0/bin/bash
# VULNERABLE ON PURPOSE: A06 shellshock-cgi
# CVE-2014-6271: the NAS firmware's GNU Bash 4.3, never patched. mod_cgi passes every request header in the
# environment, and this Bash runs the commands after a function definition in any of them.
# The status panel of the Fjordstore NAS-2400's console. It reads no request input.
echo "Content-Type: text/plain; charset=utf-8"; echo
echo "Fjordstore NAS-2400 · status"
echo "Shell: GNU bash ${BASH_VERSION%%(*}"
read -r up _ < /proc/uptime
up=${up%.*}
echo "Up $((up / 86400)) days, $((up % 86400 / 3600)) hours"
cat /var/www/data/fjordstore/volumes.txt
